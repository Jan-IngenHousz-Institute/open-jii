import { Injectable } from "@nestjs/common";

import type { AssistantTurn } from "@repo/api/domains/assistant/assistant.schema";

import { failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantTurnRepository } from "../../../core/repositories/assistant-turn.repository";
import { threadNotFound } from "../../../core/thread-not-found";

@Injectable()
export class StopTurnUseCase {
  constructor(private readonly turns: AssistantTurnRepository) {}

  async execute(threadId: string, turnId: string, userId: string): Promise<Result<AssistantTurn>> {
    // A turn whose runner died has failed, and its question may be given back.
    const closed = await this.turns.closeExpired({ threadId, userId });
    if (closed.isFailure()) return closed;

    const result = await this.turns.stop({ threadId, turnId, userId });
    if (result.isFailure()) return result;
    return result.value ? success(result.value) : failure(threadNotFound());
  }
}
