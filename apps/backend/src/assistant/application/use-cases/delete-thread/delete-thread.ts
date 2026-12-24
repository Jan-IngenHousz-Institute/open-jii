import { Injectable } from "@nestjs/common";

import { failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantThreadRepository } from "../../../core/repositories/assistant-thread.repository";
import { threadNotFound } from "../../../core/thread-not-found";

@Injectable()
export class DeleteThreadUseCase {
  constructor(private readonly repository: AssistantThreadRepository) {}

  async execute(id: string, userId: string): Promise<Result<void>> {
    const result = await this.repository.delete(id, userId);
    if (result.isFailure()) return result;
    return result.value ? success(undefined) : failure(threadNotFound());
  }
}
