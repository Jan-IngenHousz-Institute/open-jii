import { Injectable } from "@nestjs/common";

import type {
  AssistantFeedback,
  RecordAssistantFeedbackInput,
} from "@repo/api/domains/assistant/assistant.schema";

import { AppError, failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantThreadRepository } from "../../../core/repositories/assistant-thread.repository";
import { threadNotFound } from "../../../core/thread-not-found";

@Injectable()
export class RecordFeedbackUseCase {
  constructor(private readonly repository: AssistantThreadRepository) {}

  async execute(
    userId: string,
    input: RecordAssistantFeedbackInput,
  ): Promise<Result<AssistantFeedback>> {
    const result = await this.repository.recordFeedback(userId, input);
    if (result.isFailure()) return result;
    if (!result.value) return failure(threadNotFound());
    if (!result.value.feedback) {
      return failure(AppError.conflict("This thread has no finished answer yet"));
    }
    return success(result.value.feedback);
  }
}
