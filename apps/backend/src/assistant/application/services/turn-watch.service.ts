import { Injectable, Logger } from "@nestjs/common";
import type { OnModuleDestroy } from "@nestjs/common";
import { AsyncLocalStorage } from "node:async_hooks";

import type { AssistantTurnEvent } from "@repo/api/domains/assistant/assistant.schema";

import { AppError, failure, success, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { RecentChecks } from "../../../experiments/application/services/recent-checks";
import { canRetry } from "../../core/assistant-turn";
import { AssistantTurnRepository } from "../../core/repositories/assistant-turn.repository";
import type { OwnTurn, PolledTurn } from "../../core/repositories/assistant-turn.repository";

export const POLL_MS = 250;
export const HEARTBEAT_MS = 20_000;
export const SIGN_IN_CHECK_MS = 5_000;
// Longer than any answer takes, so only a reader that stopped reading meets it.
export const STREAM_LIFETIME_MS = 180_000;
export const MAX_STREAMS_PER_USER = 10;
export const MAX_STREAMS_PER_TASK = 200;

export interface TurnReader extends OwnTurn {
  /** The position of the last event the reader has. */
  after: number;
  sessionId: string;
  isSignedIn: () => Promise<boolean>;
}

interface Stream extends TurnReader {
  unsent: AssistantTurnEvent[];
  isClosed: boolean;
  /** The turn is over, but its end was not among what the last read brought. */
  hasMissedEnd: boolean;
  lifetime: NodeJS.Timeout;
  wake: () => void;
}

/**
 * Follows turns that any task may be answering, by reading their logs from the database. One
 * statement per interval serves every stream of this task, and nothing runs while there is none.
 */
@Injectable()
export class TurnWatchService implements OnModuleDestroy {
  private readonly logger = new Logger(TurnWatchService.name);
  private readonly streams = new Set<Stream>();
  // The streams of one session share each check.
  private readonly signIns = new RecentChecks(SIGN_IN_CHECK_MS);
  private isPolling = false;
  private timer: NodeJS.Timeout | undefined;
  // A check outlives the request that started it, so it runs outside that request's logging context.
  private readonly runOutsideRequest = AsyncLocalStorage.snapshot();

  constructor(private readonly turns: AssistantTurnRepository) {}

  open(reader: TurnReader, signal?: AbortSignal): Result<AsyncGenerator<AssistantTurnEvent, void>> {
    const ownStreams = [...this.streams].filter(({ userId }) => userId === reader.userId);
    if (ownStreams.length >= MAX_STREAMS_PER_USER) {
      return failure(AppError.tooManyRequests("Too many open answer streams"));
    }
    if (this.streams.size >= MAX_STREAMS_PER_TASK) {
      return failure(AppError.unavailable("Too many answer streams on this task"));
    }

    const stream: Stream = {
      ...reader,
      unsent: [],
      isClosed: false,
      hasMissedEnd: false,
      lifetime: setTimeout(() => this.close(stream), STREAM_LIFETIME_MS),
      wake: () => undefined,
    };
    this.streams.add(stream);
    const close = () => this.close(stream);
    // oRPC ends a stream that was never read without running its `finally`.
    signal?.addEventListener("abort", close, { once: true });
    if (signal?.aborted) close();
    this.runOutsideRequest(() => this.poll());

    return success(this.read(stream));
  }

  onModuleDestroy(): void {
    for (const stream of this.streams) this.close(stream);
  }

  private async *read(stream: Stream): AsyncGenerator<AssistantTurnEvent, void> {
    let checkedAt = Date.now();
    let sentAt = Date.now();
    try {
      for (;;) {
        if (stream.unsent.length === 0 && !stream.isClosed) {
          await waitFor(stream, checkedAt + SIGN_IN_CHECK_MS - Date.now());
        }
        if (Date.now() - checkedAt >= SIGN_IN_CHECK_MS) {
          const signIn = await tryCatch(() =>
            this.signIns.ask(stream.sessionId, stream.isSignedIn),
          );
          if (signIn.isFailure() || !signIn.value.isTrue) return;
          checkedAt = signIn.value.askedAt;
        }
        // The events that arrived before the stream was closed for lack of more still go out.
        const event = stream.unsent.shift();
        if (event) {
          yield event;
          if (event.type === "end") return;
          sentAt = Date.now();
        } else if (stream.isClosed) {
          if (stream.hasMissedEnd) yield* this.savedAnswer(stream);
          return;
        } else if (Date.now() - sentAt >= HEARTBEAT_MS) {
          yield { type: "heartbeat" };
          sentAt = Date.now();
        }
      }
    } finally {
      this.close(stream);
    }
  }

  /** Nothing if the turn was deleted, or if the reader already had all of its log. */
  private async *savedAnswer(stream: Stream): AsyncGenerator<AssistantTurnEvent, void> {
    const found = await this.turns.findToWatch(stream);
    if (found.isFailure() || !found.value) return;

    const { turn, lastPosition } = found.value;
    const { answer, state, failureReason, canRetry } = turn;
    if (state === "running" || lastPosition !== null) return;
    yield { type: "answer", answer };
    yield { type: "end", position: stream.after + 1, state, failureReason, canRetry };
  }

  private close(stream: Stream): void {
    clearTimeout(stream.lifetime);
    this.streams.delete(stream);
    stream.isClosed = true;
    stream.wake();
    if (this.streams.size === 0) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private poll(): void {
    if (this.isPolling || this.timer) return;
    this.isPolling = true;
    void this.readLogs().finally(() => {
      this.isPolling = false;
      if (this.streams.size === 0) return;
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.poll();
      }, POLL_MS);
    });
  }

  private async readLogs(): Promise<void> {
    const streams = [...this.streams];
    const polled = await this.turns.poll(streams);
    if (polled.isFailure()) {
      // Ended, so the readers come back with their position instead of watching a silent stream.
      this.logger.warn({ msg: "Could not read the answers being followed" });
      for (const stream of streams) this.close(stream);
      return;
    }

    for (const [index, stream] of streams.entries()) this.deliver(stream, polled.value[index]);
    const expired = streams.filter((_, index) => polled.value[index].state === "expired");
    for (const stream of new Map(expired.map((stream) => [stream.threadId, stream])).values()) {
      await this.turns.closeExpired(stream);
    }
  }

  private deliver(stream: Stream, { state, events }: PolledTurn): void {
    for (const { position, event } of events) {
      stream.after = position;
      if (event?.type === "end") {
        stream.unsent.push({ ...event, position, canRetry: canRetry(event.failureReason) });
      } else if (event) {
        stream.unsent.push({ ...event, position });
      }
    }
    if (state === "over") {
      stream.hasMissedEnd = !events.some(({ event }) => event?.type === "end");
      this.close(stream);
    } else if (events.length > 0) {
      stream.wake();
    }
  }
}

/** Until the stream has something to do, or at most for `ms`. */
function waitFor(stream: Stream, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    stream.wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}
