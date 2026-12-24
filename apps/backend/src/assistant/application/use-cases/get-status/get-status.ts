import { Injectable } from "@nestjs/common";

import type { AssistantStatus } from "@repo/api/domains/assistant/assistant.schema";
import { agentWritesEnabled } from "@repo/auth/mcp";

import { success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantTurnRepository } from "../../../core/repositories/assistant-turn.repository";
import { nextUtcDay } from "../../../core/usage-day";
import { AnswerSettingsService } from "../../services/answer-settings.service";

@Injectable()
export class GetStatusUseCase {
  constructor(
    private readonly settings: AnswerSettingsService,
    private readonly turns: AssistantTurnRepository,
  ) {}

  async execute(userId: string): Promise<Result<AssistantStatus>> {
    const { isPaused, dailyQuestions } = await this.settings.read();
    const asked = await this.turns.questionsToday(userId);
    if (asked.isFailure()) return asked;
    return success({
      isPaused,
      dailyQuestions,
      questionsLeft: Math.max(0, dailyQuestions - asked.value),
      resetsAt: nextUtcDay().toISOString(),
      canMakeChanges: agentWritesEnabled,
    });
  }
}
