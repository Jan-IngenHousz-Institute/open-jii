import type { AssistantLogEvent } from "@repo/api/domains/assistant/assistant.schema";

import type { Result } from "../../common/utils/fp-utils";
import { costMicroUsd } from "./assistant-models";
import type { AssistantModel, TokenUsage } from "./assistant-models";

export const ANSWER_MAX_LENGTH = 20_000;

// Close enough for English, until the provider reports its own count.
const CHARACTERS_PER_TOKEN = 4;
const estimateTokens = (characters: number) => Math.ceil(characters / CHARACTERS_PER_TOKEN);

export interface PositionedEvent {
  position: number;
  event: AssistantLogEvent;
}

export interface TurnUsage extends TokenUsage {
  costMicroUsd: number;
  isUsageEstimated: boolean;
}

/** What the runner holds of an answer that the database does not have yet. */
export class AnswerDraft {
  private text = "";
  private length = 0;
  private position = 0;
  private unwritten: PositionedEvent[] = [];
  private stored: Promise<unknown> = Promise.resolve();
  private readonly counted: TokenUsage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
  private isEstimated = false;
  // The call in progress, for which the provider has not reported anything yet.
  private open: { inputTokens: number; characters: number } | null = null;

  constructor(private readonly model: AssistantModel) {}

  /** Starts counting another call. One that broke off without a report keeps its estimate. */
  startCall(inputCharacters: number): void {
    if (this.open) {
      this.counted.inputTokens += this.open.inputTokens;
      this.counted.outputTokens += estimateTokens(this.open.characters);
      this.isEstimated = true;
    }
    this.open = { inputTokens: estimateTokens(inputCharacters), characters: 0 };
  }

  /** For a call that was not sent after all. */
  cancelCall(): void {
    this.open = null;
  }

  get isEmpty(): boolean {
    return this.length === 0;
  }

  /** Whether all of the text fitted. */
  add(text: string): boolean {
    // Postgres stores no NUL in JSON.
    const storable = text.replaceAll("\0", "");
    const fitting = storable.slice(0, ANSWER_MAX_LENGTH - this.length);
    this.text += fitting;
    this.length += fitting.length;
    this.open ??= { inputTokens: 0, characters: 0 };
    this.open.characters += fitting.length;
    return fitting.length === storable.length;
  }

  addUsage(usage: TokenUsage): void {
    this.counted.inputTokens += usage.inputTokens;
    this.counted.cachedInputTokens += usage.cachedInputTokens;
    this.counted.outputTokens += usage.outputTokens;
    this.open = null;
  }

  usage(): TurnUsage {
    const usage = {
      inputTokens: this.counted.inputTokens + (this.open?.inputTokens ?? 0),
      cachedInputTokens: this.counted.cachedInputTokens,
      outputTokens: this.counted.outputTokens + estimateTokens(this.open?.characters ?? 0),
    };
    return {
      ...usage,
      costMicroUsd: costMicroUsd(this.model, usage),
      isUsageEstimated: this.isEstimated || this.open !== null,
    };
  }

  /** Every event not yet written. They keep their positions, so writing one twice is harmless. */
  events({ isLast = false } = {}): PositionedEvent[] {
    // Postgres refuses half a character pair, and the other half may still arrive.
    const isCut = !isLast && /[\uD800-\uDBFF]$/.test(this.text);
    const ready = isCut ? this.text.slice(0, -1) : this.text;
    if (ready) {
      this.text = isCut ? this.text.slice(-1) : "";
      this.unwritten.push({
        position: ++this.position,
        event: { type: "text", text: ready.toWellFormed() },
      });
    }
    return [...this.unwritten];
  }

  /** Stores what is pending. Each write waits for the one before, so usage never goes backwards. */
  store(
    write: (events: PositionedEvent[], usage: TurnUsage) => Promise<Result<boolean>>,
  ): Promise<Result<boolean>> {
    const stored = this.stored.then(async () => {
      const events = this.events();
      const written = await write(events, this.usage());
      if (written.isSuccess() && written.value) {
        this.unwritten = this.unwritten.slice(events.length);
      }
      return written;
    });
    this.stored = stored;
    return stored;
  }
}
