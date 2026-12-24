import { Inject, Injectable, Logger } from "@nestjs/common";
import type { OnModuleDestroy } from "@nestjs/common";
import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as delay } from "node:timers/promises";

import type {
  AssistantEnding,
  AssistantFailureReason,
} from "@repo/api/domains/assistant/assistant.schema";

import { ErrorCodes } from "../../../common/utils/error-codes";
import type { Result } from "../../../common/utils/fp-utils";
import { success } from "../../../common/utils/fp-utils";
import { AnswerDraft } from "../../core/answer-draft";
import { INSTRUCTIONS } from "../../core/instructions";
import { ANSWER_MODEL, AnswerModelError } from "../../core/ports/answer-model.port";
import type { AnswerMessage, AnswerModel, AnswerRequest } from "../../core/ports/answer-model.port";
import { AssistantTurnRepository } from "../../core/repositories/assistant-turn.repository";
import type { OwnTurn, TurnLease } from "../../core/repositories/assistant-turn.repository";

export const TIME_LIMIT_MS = 120_000;
const WRITE_MS = 150;
// How soon a runner without new text notices that its turn was stopped.
export const RENEW_MS = 2_000;
const RETRY_DELAY_MS = 1_000;
const HISTORY_MAX_LENGTH = 40_000;

export interface AnswerRun
  extends TurnLease,
    OwnTurn,
    Omit<AnswerRequest, "turnId" | "userId" | "messages" | "signal" | "confirmSend"> {
  question: string;
}

const SUCCEEDED: AssistantEnding = { state: "succeeded", failureReason: null };
const failed = (failureReason: AssistantFailureReason): AssistantEnding => ({
  state: "failed",
  failureReason,
});

/** Why a run ends before the model does. A lost run is no longer this runner's to end. */
type Interruption = "lost" | Extract<AssistantFailureReason, "interrupted" | "time_limit">;

class Interrupt {
  private readonly controller = new AbortController();
  reason: Interruption | null = null;

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  raise(reason: Interruption): void {
    this.reason ??= reason;
    this.controller.abort();
  }

  /** How the interrupted run ends, or null while nothing interrupted it. */
  ending(): AssistantEnding | null {
    if (!this.reason) return null;
    return failed(this.reason === "time_limit" ? "time_limit" : "interrupted");
  }
}

/** Answers questions apart from the requests that asked them, and saves as it goes. */
@Injectable()
export class AnswerRunnerService implements OnModuleDestroy {
  private readonly logger = new Logger(AnswerRunnerService.name);
  private readonly runs = new Map<Interrupt, Promise<void>>();
  private isShuttingDown = false;
  // A run outlives its request, so it runs outside that request's logging context.
  private readonly runOutsideRequest = AsyncLocalStorage.snapshot();

  constructor(
    private readonly turns: AssistantTurnRepository,
    @Inject(ANSWER_MODEL) private readonly model: AnswerModel,
  ) {}

  start(run: AnswerRun): void {
    const interrupt = new Interrupt();
    if (this.isShuttingDown) interrupt.raise("interrupted");
    const running = this.runOutsideRequest(() => this.run(run, interrupt))
      .catch((error: unknown) => this.logFailure(run.turnId, "interrupted", error))
      .finally(() => this.runs.delete(interrupt));
    this.runs.set(interrupt, running);
  }

  async onModuleDestroy(): Promise<void> {
    this.isShuttingDown = true;
    for (const interrupt of this.runs.keys()) interrupt.raise("interrupted");
    await Promise.all(this.runs.values());
  }

  private async run(run: AnswerRun, interrupt: Interrupt): Promise<void> {
    const draft = new AnswerDraft(run.model);
    const deadline = setTimeout(() => interrupt.raise("time_limit"), TIME_LIMIT_MS);
    const done = new AbortController();
    const writing = this.keepWriting(run, draft, interrupt, done.signal);
    const ending = await this.produce(run, draft, interrupt).finally(() => {
      clearTimeout(deadline);
      done.abort();
    });
    await writing;

    const isSaved = interrupt.reason !== "lost" && (await this.save(run, draft, ending));
    // Without its lease a runner can only end its turn as one whose runner is gone.
    if (!isSaved) await this.turns.closeExpired(run);
  }

  private async produce(
    run: AnswerRun,
    draft: AnswerDraft,
    interrupt: Interrupt,
  ): Promise<AssistantEnding> {
    const { turnId, userId, organizationId, model, effort } = run;
    const { signal } = interrupt;
    const history = await this.earlierMessages(run);
    if (history.isFailure()) {
      this.logFailure(turnId, "interrupted", history.error);
      return failed("interrupted");
    }
    const messages: AnswerMessage[] = [
      { role: "system", content: INSTRUCTIONS },
      ...history.value,
      { role: "user", content: run.question },
    ];

    const inputCharacters = messages.reduce((length, { content }) => length + content.length, 0);

    for (let attempt = 1; ; attempt++) {
      try {
        const chunks = this.model.answer({
          ...{ turnId, userId, organizationId, model, effort },
          messages,
          signal,
          confirmSend: () => this.confirmSend(run, draft, interrupt, inputCharacters),
        });
        for await (const chunk of untilAborted(chunks, signal)) {
          if (chunk.type === "usage") draft.addUsage(chunk.usage);
          else if (!draft.add(chunk.text)) return failed("answer_too_long");
        }
        return draft.isEmpty ? failed("provider_error") : SUCCEEDED;
      } catch (error) {
        const interrupted = interrupt.ending();
        if (interrupted) return interrupted;

        const reason = error instanceof AnswerModelError ? error.reason : "provider_error";
        const willRetry = reason === "provider_error" && draft.isEmpty && attempt === 1;
        this.logFailure(turnId, reason, error);
        if (!willRetry) return failed(reason);
        await delay(RETRY_DELAY_MS, undefined, { signal }).catch(() => undefined);
      }
    }
  }

  /**
   * Whether the database says this turn is still ours, so the question may go to the provider. The
   * same write stores what the call will cost, for a turn that is stopped right after.
   */
  private async confirmSend(
    run: AnswerRun,
    draft: AnswerDraft,
    interrupt: Interrupt,
    inputCharacters: number,
  ): Promise<boolean> {
    if (interrupt.ending()) return false;

    draft.startCall(inputCharacters);
    const isHeld = await this.holds(run, draft, interrupt);
    if (!isHeld) draft.cancelCall();
    return isHeld;
  }

  /**
   * Whether the turn is still this runner's. Interrupts the run once it is not. Also stores what is
   * pending, so a turn that is stopped next keeps all of it.
   */
  private async holds(run: AnswerRun, draft: AnswerDraft, interrupt: Interrupt): Promise<boolean> {
    const held = await draft.store((events, usage) => this.turns.record(run, events, usage));
    if (held.isSuccess() && held.value) return !interrupt.ending();
    if (held.isFailure()) {
      this.logFailure(run.turnId, "interrupted", held.error);
      interrupt.raise("interrupted");
    } else if (!held.value) {
      interrupt.raise("lost");
    }
    return false;
  }

  /** Stores the end of the answer. False if the turn is no longer this runner's, or on failure. */
  private async save(run: AnswerRun, draft: AnswerDraft, ending: AssistantEnding) {
    const events = draft.events({ isLast: true });
    for (let attempt = 1; ; attempt++) {
      const finished = await this.turns.finish(run, events, draft.usage(), ending);
      if (finished.isSuccess()) return finished.value;

      this.logger.error({
        msg: "Could not save the end of an answer",
        errorCode: ErrorCodes.ASSISTANT_ANSWER_NOT_SAVED,
        turnId: run.turnId,
        error: finished.error.code,
      });
      if (attempt === 2) return false;
      await delay(RETRY_DELAY_MS);
    }
  }

  private logFailure(turnId: string, reason: AssistantFailureReason, error: unknown): void {
    this.logger.warn({
      msg: "Answer failed",
      errorCode: ErrorCodes.ASSISTANT_ANSWER_FAILED,
      turnId,
      reason,
      status: error instanceof AnswerModelError ? error.status : null,
      // Its message can hold the question or what the provider said.
      error: error instanceof Error ? error.name : typeof error,
    });
  }

  /** Writes the new text in small batches and renews the lease, until the answer is done. */
  private async keepWriting(
    run: AnswerRun,
    draft: AnswerDraft,
    interrupt: Interrupt,
    done: AbortSignal,
  ): Promise<void> {
    let writtenAt = Date.now();
    while (!interrupt.signal.aborted) {
      await delay(WRITE_MS, undefined, { signal: done }).catch(() => undefined);
      if (done.aborted) return;

      if (draft.events().length === 0 && Date.now() - writtenAt < RENEW_MS) continue;
      const written = await draft.store((events, usage) => this.turns.record(run, events, usage));
      // A failed write is tried again with the next one.
      if (written.isFailure()) continue;
      if (!written.value) {
        interrupt.raise("lost");
        return;
      }
      writtenAt = Date.now();
    }
  }

  private async earlierMessages(run: AnswerRun): Promise<Result<AnswerMessage[]>> {
    const turns = await this.turns.history(run);
    if (turns.isFailure()) return turns;

    const messages: AnswerMessage[] = [];
    let length = 0;
    for (const { question, answer } of turns.value) {
      const text = answer.map((part) => part.text).join("\n\n");
      length += question.length + text.length;
      if (length > HISTORY_MAX_LENGTH) break;
      if (!text) continue;
      messages.unshift({ role: "user", content: question }, { role: "assistant", content: text });
    }
    return success(messages);
  }
}

/** Leaves the source as soon as the signal aborts, also when the source does not react to it. */
async function* untilAborted<T>(source: AsyncIterable<T>, signal: AbortSignal): AsyncGenerator<T> {
  const iterator = source[Symbol.asyncIterator]();
  const aborted = Promise.withResolvers<never>();
  const leave = () => aborted.reject(new Error("Aborted"));
  aborted.promise.catch(() => undefined);
  signal.addEventListener("abort", leave, { once: true });
  if (signal.aborted) leave();
  try {
    for (;;) {
      const next = await Promise.race([aborted.promise, iterator.next()]);
      if (next.done) return;
      yield next.value;
    }
  } finally {
    signal.removeEventListener("abort", leave);
    // Not awaited: a source that ignores the signal would hold it up.
    void iterator.return?.().catch(() => undefined);
  }
}
