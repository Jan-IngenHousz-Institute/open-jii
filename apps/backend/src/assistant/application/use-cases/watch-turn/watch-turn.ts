import { Injectable } from "@nestjs/common";

import type { AssistantTurnEvent } from "@repo/api/domains/assistant/assistant.schema";

import { AppError, failure } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantTurnRepository } from "../../../core/repositories/assistant-turn.repository";
import { threadNotFound } from "../../../core/thread-not-found";
import { TurnWatchService } from "../../services/turn-watch.service";
import type { TurnReader } from "../../services/turn-watch.service";

@Injectable()
export class WatchTurnUseCase {
  constructor(
    private readonly turns: AssistantTurnRepository,
    private readonly watch: TurnWatchService,
  ) {}

  async execute(
    reader: TurnReader,
    signal?: AbortSignal,
  ): Promise<Result<AsyncGenerator<AssistantTurnEvent, void>>> {
    const found = await this.turns.findToWatch(reader);
    if (found.isFailure()) return found;
    if (!found.value) return failure(threadNotFound());

    const { turn, lastPosition } = found.value;
    // A finished turn always had a log, so without one it was removed and any position is honest.
    const isLogRemoved = lastPosition === null && turn.state !== "running";
    if (!isLogRemoved && reader.after > (lastPosition ?? 0)) {
      return failure(AppError.badRequest("The answer has no such position"));
    }
    return this.watch.open(reader, signal);
  }
}
