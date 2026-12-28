import { Injectable } from "@nestjs/common";

import type { AssistantThreadSummary } from "@repo/api/domains/assistant/assistant.schema";

import { failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantThreadRepository } from "../../../core/repositories/assistant-thread.repository";
import { threadNotFound } from "../../../core/thread-not-found";

@Injectable()
export class RenameThreadUseCase {
  constructor(private readonly repository: AssistantThreadRepository) {}

  async execute(
    id: string,
    userId: string,
    title: string,
  ): Promise<Result<AssistantThreadSummary>> {
    const result = await this.repository.rename(id, userId, title);
    if (result.isFailure()) return result;
    return result.value ? success(result.value) : failure(threadNotFound());
  }
}
