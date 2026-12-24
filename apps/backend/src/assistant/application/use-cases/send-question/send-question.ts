import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";

import { FEATURE_FLAGS } from "@repo/analytics";
import type { FlagUser } from "@repo/analytics";
import { ASSISTANT_QUESTION_MAX_LENGTH } from "@repo/api/domains/assistant/assistant.schema";
import type {
  AssistantTurn,
  SendAssistantQuestionInput,
} from "@repo/api/domains/assistant/assistant.schema";

import type { AssistantCaller } from "../../../../common/modules/mcp/services/auth/session-authority";
import { AppError, failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { ANALYTICS_PORT } from "../../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../../core/ports/analytics.port";
import { AssistantTurnRepository } from "../../../core/repositories/assistant-turn.repository";
import { threadTitle } from "../../../core/thread-title";
import { AnswerRunnerService } from "../../services/answer-runner.service";
import { AnswerSettingsService } from "../../services/answer-settings.service";
import { PageReaderService } from "../../services/page-reader.service";

export interface Asker extends FlagUser {
  sessionId: string;
  organizationId: string | null;
}

@Injectable()
export class SendQuestionUseCase {
  constructor(
    @Inject(ANALYTICS_PORT) private readonly analytics: AnalyticsPort,
    private readonly pages: PageReaderService,
    private readonly settings: AnswerSettingsService,
    private readonly turns: AssistantTurnRepository,
    private readonly runner: AnswerRunnerService,
  ) {}

  async execute(user: Asker, input: SendAssistantQuestionInput): Promise<Result<AssistantTurn>> {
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

    // The page of a question that was already sent may be gone by now, and nobody needs it.
    const wasSent = await this.turns.wasSent({ threadId, turnId, userId: user.id });
    if (wasSent.isFailure()) return wasSent;

    const caller = this.callerFor(user);
    const page =
      input.page && !wasSent.value ? await this.pages.read(caller, input.page) : success(null);
    if (page.isFailure()) return page;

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
        caller,
        page: page.value,
        userId: user.id,
        organizationId: user.organizationId,
        model: settings.model,
        effort: settings.effort,
      });
    }
    return success(claimed.value.turn);
  }

  /** Asked again before every step, so what is revoked meanwhile ends the answer. */
  private callerFor({ id, email, sessionId }: Asker): AssistantCaller {
    return {
      session: { id: sessionId, userId: id },
      mayUseAssistant: () =>
        this.analytics.isFeatureFlagEnabled(FEATURE_FLAGS.RESEARCH_ASSISTANT, { id, email }),
      changesWithoutAsking: () => Promise.resolve(false),
    };
  }
}
