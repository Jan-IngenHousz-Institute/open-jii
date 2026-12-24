import { Injectable } from "@nestjs/common";

import type { AssistantThread } from "@repo/api/domains/assistant/assistant.schema";

import { failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantThreadRepository } from "../../../core/repositories/assistant-thread.repository";
import { AssistantTurnRepository } from "../../../core/repositories/assistant-turn.repository";
import { threadNotFound } from "../../../core/thread-not-found";

@Injectable()
export class GetThreadUseCase {
  constructor(
    private readonly repository: AssistantThreadRepository,
    private readonly turns: AssistantTurnRepository,
  ) {}

  async execute(id: string, userId: string): Promise<Result<AssistantThread>> {
    let result = await this.repository.findWithTurns(id, userId);
    if (result.isSuccess() && result.value?.turns.some(({ state }) => state === "running")) {
      const closed = await this.turns.closeExpired({ threadId: id, userId });
      if (closed.isFailure()) return closed;
      result = await this.repository.findWithTurns(id, userId);
    }
    if (result.isFailure()) return result;
    return result.value ? success(result.value) : failure(threadNotFound());
  }
}
