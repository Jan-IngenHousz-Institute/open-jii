import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";

import { ASSISTANT_QUESTION_MAX_LENGTH } from "@repo/api/domains/assistant/assistant.schema";
import type {
  AssistantTurn,
  SendAssistantQuestionInput,
} from "@repo/api/domains/assistant/assistant.schema";

import { AppError, failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantTurnRepository } from "../../../core/repositories/assistant-turn.repository";
import { threadTitle } from "../../../core/thread-title";
import { AnswerRunnerService } from "../../services/answer-runner.service";
import { AnswerSettingsService } from "../../services/answer-settings.service";

@Injectable()
export class SendQuestionUseCase {
  constructor(
    private readonly settings: AnswerSettingsService,
    private readonly turns: AssistantTurnRepository,
    private readonly runner: AnswerRunnerService,
  ) {}

  async execute(
    user: { id: string; organizationId: string | null },
    input: SendAssistantQuestionInput,
  ): Promise<Result<AssistantTurn>> {
    const { id: threadId, turnId, question } = input;
    if (question.length > ASSISTANT_QUESTION_MAX_LENGTH) {
      return failure(
        AppError.reason("The question is too long", "ASSISTANT_QUESTION_TOO_LONG", {
          maxLength: ASSISTANT_QUESTION_MAX_LENGTH,
        }),
      );
    }

    // Apart from the claim, so it lasts when the claim is refused.
    const closed = await this.turns.closeExpired({ threadId, userId: user.id });
    if (closed.isFailure()) return closed;

    const settings = await this.settings.read();
    const leaseId = randomUUID();
    const claimed = await this.turns.claim(
      user.id,
      input,
      threadTitle(question),
      settings,
      leaseId,
    );
    if (claimed.isFailure()) return claimed;

    if (claimed.value.isNew) {
      this.runner.start({
        threadId,
        turnId,
        leaseId,
        question,
        userId: user.id,
        organizationId: user.organizationId,
        model: settings.model,
        effort: settings.effort,
      });
    }
    return success(claimed.value.turn);
  }
}
