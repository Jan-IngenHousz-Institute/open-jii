import { Logger } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { vi } from "vitest";
import type { Mock } from "vitest";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { AppError, failure, success } from "../../../common/utils/fp-utils";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import { NotificationRepository } from "../../core/repositories/notification.repository";
import {
  READ_RETENTION_DAYS,
  RETENTION_DAYS,
  NotificationRetentionService,
} from "./notification-retention.service";

const PERIODS = { readAfterDays: 90, allAfterDays: 365, batchSize: 2000 };

describe("NotificationRetentionService", () => {
  let service: NotificationRetentionService;
  let deleteExpiredBatch: Mock<NotificationRepository["deleteExpiredBatch"]>;
  let reportError: ReturnType<typeof vi.fn>;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    deleteExpiredBatch = vi.fn().mockResolvedValue(success({ skipped: false, deleted: 0 }));
    reportError = vi.fn();

    const module = await Test.createTestingModule({
      providers: [
        NotificationRetentionService,
        {
          provide: NotificationRepository,
          useValue: { deleteExpiredBatch },
        },
        { provide: ANALYTICS_PORT, useValue: { reportError } },
      ],
    }).compile();

    service = module.get(NotificationRetentionService);

    logSpy = vi.spyOn(Logger.prototype, "log").mockImplementation(() => {
      /* no-op */
    });
    warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => {
      /* no-op */
    });
    errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {
      /* no-op */
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("deletes with the retention periods and a batch of 2,000", async () => {
    await service.run();

    expect(deleteExpiredBatch).toHaveBeenCalledExactlyOnceWith(PERIODS);
  });

  it("deletes batches until one comes back short, and logs the counts", async () => {
    deleteExpiredBatch
      .mockResolvedValueOnce(success({ skipped: false, deleted: 2000 }))
      .mockResolvedValueOnce(success({ skipped: false, deleted: 2000 }))
      .mockResolvedValueOnce(success({ skipped: false, deleted: 5 }));

    await service.run();

    expect(deleteExpiredBatch).toHaveBeenCalledTimes(3);
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "notification-retention", deleted: 4005, batches: 3 }),
    );
    expect(warnSpy).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("stops and logs a skip when another task acquires the lock between batches", async () => {
    deleteExpiredBatch
      .mockResolvedValueOnce(success({ skipped: false, deleted: 2000 }))
      .mockResolvedValueOnce(success({ skipped: true }));

    await service.run();

    expect(deleteExpiredBatch).toHaveBeenCalledTimes(2);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: expect.stringContaining("another task") as unknown,
        operation: "notification-retention",
      }),
    );
    expect(errorSpy).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("stops at a failed batch and reports the delete once", async () => {
    const error = AppError.repositoryError("connection reset");
    deleteExpiredBatch
      .mockResolvedValueOnce(success({ skipped: false, deleted: 2000 }))
      .mockResolvedValueOnce(failure(error));

    await expect(service.run()).resolves.toBeUndefined();

    expect(deleteExpiredBatch).toHaveBeenCalledTimes(2);
    expect(logSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: ErrorCodes.NOTIFICATION_RETENTION_FAILED,
        operation: "notification-retention",
        stage: "delete",
      }),
    );
    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
      operation: "notification-retention",
      stage: "delete",
      error_code: ErrorCodes.NOTIFICATION_RETENTION_FAILED,
      $exception_fingerprint: "notification-retention:delete",
    });
  });

  it("keeps the periods the page states: read notifications are kept for 90 days, unread ones for a year", () => {
    expect(READ_RETENTION_DAYS).toBe(90);
    expect(RETENTION_DAYS).toBe(365);
  });
});
