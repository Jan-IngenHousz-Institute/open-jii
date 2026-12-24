import type {
  AssistantChartPart,
  AssistantLogEvent,
  AssistantMemoryPart,
  AssistantStepCode,
  AssistantStepGuide,
} from "@repo/api/domains/assistant/assistant.schema";

import type { Result } from "../../common/utils/fp-utils";
import type { AnswerSources } from "./answer-sources";
import { costMicroUsd } from "./assistant-models";
import type { AssistantModel, TokenUsage } from "./assistant-models";

export const ANSWER_MAX_LENGTH = 20_000;

// Close enough for English, until the provider reports its own count.
const CHARACTERS_PER_TOKEN = 4;
const estimateTokens = (characters: number) => Math.ceil(characters / CHARACTERS_PER_TOKEN);

// A mark as the model writes it: one number or several, and sometimes a remark. Whatever a reader
// finds with ASSISTANT_MARKS is one of these, so no number reaches a reader unchecked.
const NUMBERS = String.raw`\s*\d+\s*(?:[,;]\s*\d+\s*)*`;
const REMARK = "†[^【】\n]{0,80}";
const MARK = new RegExp(`^( ?)【(${NUMBERS})(?:${REMARK})?】`);
/** What can still become a mark, with the space that goes if the mark does. */
const STARTED = String.raw`^( ?)【(?:\s*|${NUMBERS}(?:[,;]\s*|${REMARK})?)`;
const STARTED_MARK = new RegExp(`${STARTED}$`);
const BROKEN_MARK = new RegExp(`${STARTED}(?=【)`);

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
  /** The end of the model's text, while it can still become a mark. */
  private unread = "";
  private text = "";
  private length = 0;
  private steps = 0;
  private position = 0;
  private unwritten: PositionedEvent[] = [];
  private stored: Promise<unknown> = Promise.resolve();
  /** The reader's number of each source the text marks, by the number the model knows it by. */
  private readonly cited = new Map<number, number>();
  private readonly counted: TokenUsage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
  private isEstimated = false;
  // The call in progress, for which the provider has not reported anything yet.
  private open: { inputTokens: number; characters: number; isSent: boolean } | null = null;

  constructor(
    private readonly model: AssistantModel,
    private readonly sources: AnswerSources,
  ) {}

  /**
   * Starts counting another call, which may still be refused. One before it that broke off without a
   * report keeps its estimate.
   */
  startCall(inputCharacters: number): void {
    if (this.open) {
      this.counted.inputTokens += this.open.inputTokens;
      this.counted.outputTokens += estimateTokens(this.open.characters);
      this.isEstimated = true;
    }
    this.open = { inputTokens: estimateTokens(inputCharacters), characters: 0, isSent: false };
  }

  /** Says whether the call goes to the provider. */
  settleCall(isSent: boolean): void {
    this.open = isSent && this.open ? { ...this.open, isSent } : null;
  }

  get hasText(): boolean {
    return this.length > 0;
  }

  /** Whether the model has produced nothing at all, so it can be asked again. */
  get isEmpty(): boolean {
    return !this.hasText && !this.unread && this.steps === 0;
  }

  /** Whether all of the text fitted. */
  add(text: string): boolean {
    this.open ??= { inputTokens: 0, characters: 0, isSent: true };
    this.open.characters += text.length;
    // Postgres stores no NUL in JSON.
    this.unread += text.replaceAll("\0", "");
    return this.read();
  }

  /** Call it once the model has said all it will say, or does something else first. */
  endText(): boolean {
    if (!this.read()) return false;
    const rest = this.unread.replace(STARTED_MARK, "");
    this.unread = "";
    return this.write(rest);
  }

  startStep(code: AssistantStepCode, guide?: AssistantStepGuide): number {
    this.endText();
    this.push({ type: "step", step: ++this.steps, code, state: "started", guide });
    return this.steps;
  }

  finishStep(step: number, code: AssistantStepCode, guide?: AssistantStepGuide): void {
    this.push({ type: "step", step, code, state: "finished", guide });
  }

  /** Its source goes first, under the number that a mark of the same source has. */
  addChart({ source, ...chart }: Omit<AssistantChartPart, "type">): void {
    this.push({ type: "chart", ...chart, source: this.cite(source) });
  }

  /** Every event not yet written and then `part`, for a write that has to store them together. */
  eventsWith(part: AssistantMemoryPart): PositionedEvent[] {
    return [...this.events(), { position: this.position + 1, event: part }];
  }

  /** Call it once `eventsWith` is stored, so the part keeps the position it was stored under. */
  addMemory(part: AssistantMemoryPart): void {
    this.push(part);
  }

  addUsage(usage: TokenUsage): void {
    this.counted.inputTokens += usage.inputTokens;
    this.counted.cachedInputTokens += usage.cachedInputTokens;
    this.counted.outputTokens += usage.outputTokens;
    this.open = null;
  }

  /**
   * Counts a call that may still be refused as well, because the turn can be stopped right after it
   * is sent. The last count is made without it.
   */
  usage({ isLast = false } = {}): TurnUsage {
    const open = isLast && !this.open?.isSent ? null : this.open;
    const usage = {
      inputTokens: this.counted.inputTokens + (open?.inputTokens ?? 0),
      cachedInputTokens: this.counted.cachedInputTokens,
      outputTokens: this.counted.outputTokens + estimateTokens(open?.characters ?? 0),
    };
    return {
      ...usage,
      costMicroUsd: costMicroUsd(this.model, usage),
      isUsageEstimated: this.isEstimated || open !== null,
    };
  }

  /** Every event not yet written. They keep their positions, so writing one twice is harmless. */
  events({ isLast = false } = {}): PositionedEvent[] {
    if (isLast) this.endText();
    // Postgres refuses half a character pair, and the other half may still arrive.
    const isCut = !isLast && /[\uD800-\uDBFF]$/.test(this.text);
    const half = isCut ? this.text.slice(-1) : "";
    if (isCut) this.text = this.text.slice(0, -1);
    this.pushText();
    this.text = half;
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

  /**
   * Takes in what can no longer become a mark, so it gives the same text however the model's text was
   * cut into pieces. Whether all of it fitted.
   */
  private read(): boolean {
    for (;;) {
      const next = this.unread.search(/ ?【| $/);
      if (!this.write(this.take(next === -1 ? this.unread.length : next))) return false;
      if (!this.unread || this.unread === " " || STARTED_MARK.test(this.unread)) return true;

      const mark = MARK.exec(this.unread);
      const broken = BROKEN_MARK.exec(this.unread);
      if (mark) {
        const [whole, space, numbers] = mark;
        this.take(whole.length);
        if (!this.mark(space, numbers.split(/[,;]/).map(Number))) return false;
      } else if (broken) {
        // Its space goes to the bracket after it. Without this, two halves could make a mark.
        const [whole, space] = broken;
        this.take(whole.length);
        this.unread = space + this.unread;
      } else if (!this.write(this.take(this.unread.indexOf("【") + 1))) return false;
    }
  }

  private take(length: number): string {
    const taken = this.unread.slice(0, length);
    this.unread = this.unread.slice(length);
    return taken;
  }

  /** Leaves out every number that no source has. */
  private mark(space: string, numbers: number[]): boolean {
    let before = space;
    for (const number of new Set(numbers)) {
      if (!this.sources.find(number)) continue;
      const mark = `${before}【${this.cited.get(number) ?? this.cited.size + 1}】`;
      if (this.length + mark.length > ANSWER_MAX_LENGTH) return this.overflow();
      this.cite(number);
      this.write(mark);
      before = "";
    }
    return true;
  }

  /** The reader's number of a source, which is sent the first time. */
  private cite(number: number): number {
    const known = this.cited.get(number);
    if (known !== undefined) return known;
    const source = this.sources.find(number);
    if (!source) throw new Error(`No source ${number}`);
    const shown = this.cited.size + 1;
    this.cited.set(number, shown);
    this.push({ type: "source", number: shown, source });
    return shown;
  }

  private write(text: string): boolean {
    const fitting = text.slice(0, ANSWER_MAX_LENGTH - this.length);
    this.text += fitting;
    this.length += fitting.length;
    return fitting.length === text.length || this.overflow();
  }

  /** Nothing may follow a part that did not fit. */
  private overflow(): false {
    this.unread = "";
    return false;
  }

  /** After the text so far, so the log keeps the order. */
  private push(event: AssistantLogEvent): void {
    this.pushText();
    this.unwritten.push({ position: ++this.position, event });
  }

  private pushText(): void {
    if (!this.text) return;
    const text = this.text.toWellFormed();
    this.text = "";
    this.unwritten.push({ position: ++this.position, event: { type: "text", text } });
  }
}
