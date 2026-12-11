import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";

import { ErrorCodes } from "../../../common/utils/error-codes";
import type { AppError } from "../../../common/utils/fp-utils";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../core/ports/analytics.port";
import { NotificationRepository } from "../../core/repositories/notification.repository";
import type { RetentionPeriods } from "../../core/repositories/notification.repository";

export const READ_RETENTION_DAYS = 90;
export const RETENTION_DAYS = 365;
export const RETENTION_BATCH_SIZE = 2000;
export const RETENTION_CRON = "notification-retention";

const OPERATION = "notification-retention";

const RETENTION_PERIODS: RetentionPeriods = {
  readAfterDays: READ_RETENTION_DAYS,
  allAfterDays: RETENTION_DAYS,
  batchSize: RETENTION_BATCH_SIZE,
};

@Injectable()
export class NotificationRetentionService {
  private readonly logger = new Logger(NotificationRetentionService.name);

  constructor(
    private readonly notificationRepository: NotificationRepository,
    @Inject(ANALYTICS_PORT)
    private readonly analyticsPort: AnalyticsPort,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: RETENTION_CRON, timeZone: "UTC" })
  async runOnSchedule(): Promise<void> {
    await this.run();
  }

  /** Every task fires the schedule. Only one task can delete a batch at a time. */
  async run(periods: RetentionPeriods = RETENTION_PERIODS): Promise<void> {
    let deleted = 0;
    let batches = 0;
    let removed = 0;

    do {
      const batch = await this.notificationRepository.deleteExpiredBatch(periods);
      if (batch.isFailure()) {
        this.reportFailure(batch.error);
        return;
      }
      if (batch.value.skipped) {
        this.logger.log({
          msg: "Notification retention skipped: another task is running it",
          operation: OPERATION,
        });
        return;
      }
      removed = batch.value.deleted;
      deleted += removed;
      batches++;
    } while (removed === periods.batchSize);

    this.logger.log({
      msg: "Notification retention completed",
      operation: OPERATION,
      deleted,
      batches,
    });
  }

  private reportFailure(error: AppError): void {
    const stage = "delete";
    this.logger.error({
      msg: "Notification retention failed",
      errorCode: ErrorCodes.NOTIFICATION_RETENTION_FAILED,
      operation: OPERATION,
      stage,
      error,
    });
    this.analyticsPort.reportError(error, {
      operation: OPERATION,
      stage,
      error_code: ErrorCodes.NOTIFICATION_RETENTION_FAILED,
      $exception_fingerprint: `${OPERATION}:${stage}`,
    });
  }
}
