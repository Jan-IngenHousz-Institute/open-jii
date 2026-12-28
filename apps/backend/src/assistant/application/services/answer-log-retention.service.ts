import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { AssistantThreadRepository } from "../../core/repositories/assistant-thread.repository";
import { AssistantTurnRepository } from "../../core/repositories/assistant-turn.repository";

@Injectable()
export class AnswerLogRetentionService {
  private readonly logger = new Logger(AnswerLogRetentionService.name);

  constructor(
    private readonly turns: AssistantTurnRepository,
    private readonly threads: AssistantThreadRepository,
  ) {}

  @Cron("0 * * * *")
  async purge(): Promise<void> {
    const purged = await Promise.all([this.turns.purgeLogs(), this.threads.purgeDeleted()]);
    for (const result of purged) {
      if (result.isSuccess()) continue;
      // Answers are then kept for longer than the day we promise.
      this.logger.error({
        msg: "Could not remove old answer logs",
        errorCode: ErrorCodes.ASSISTANT_CLEAN_UP_FAILED,
        error: result.error.code,
      });
    }
  }
}
