import { Injectable } from "@nestjs/common";

import type { AssistantThread } from "@repo/api/domains/assistant/assistant.schema";

import { failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantThreadRepository } from "../../../core/repositories/assistant-thread.repository";
import { threadNotFound } from "../../../core/thread-not-found";

@Injectable()
export class GetThreadUseCase {
  constructor(private readonly repository: AssistantThreadRepository) {}

  async execute(id: string, userId: string): Promise<Result<AssistantThread>> {
    const result = await this.repository.findWithTurns(id, userId);
    if (result.isFailure()) return result;
    return result.value ? success(result.value) : failure(threadNotFound());
  }
}
