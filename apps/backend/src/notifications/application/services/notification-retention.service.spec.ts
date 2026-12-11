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
  let withRetentionLock: Mock<(work: () => Promise<unknown>) => Promise<unknown>>;
  let deleteExpiredBatch: Mock<(periods: unknown) => Promise<unknown>>;
  let reportError: ReturnType<typeof vi.fn>;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    withRetentionLock = vi.fn(async (work: () => Promise<unknown>) =>
      success({ ran: true, value: await work() }),
    );
    deleteExpiredBatch = vi.fn().mockResolvedValue(success(0));
    reportError = vi.fn();

    const module = await Test.createTestingModule({
      providers: [
        NotificationRetentionService,
        {
          provide: NotificationRepository,
          useValue: { withRetentionLock, deleteExpiredBatch },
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

  const expectReportedOnce = (error: AppError, stage: string) => {
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: ErrorCodes.NOTIFICATION_RETENTION_FAILED,
        operation: "notification-retention",
        stage,
      }),
    );
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(error, {
      operation: "notification-retention",
      stage,
      error_code: ErrorCodes.NOTIFICATION_RETENTION_FAILED,
      $exception_fingerprint: `notification-retention:${stage}`,
    });
  };

  it("deletes with the retention periods and a batch of 2,000 while it holds the lock", async () => {
    let inside = false;
    withRetentionLock.mockImplementation(async (work: () => Promise<unknown>) => {
      inside = true;
      const value = await work();
      inside = false;
      return success({ ran: true, value });
    });
    deleteExpiredBatch.mockImplementation(() => {
      expect(inside).toBe(true);
      return Promise.resolve(success(0));
    });

    await service.run();

    expect(withRetentionLock).toHaveBeenCalledTimes(1);
    expect(deleteExpiredBatch).toHaveBeenCalledWith(PERIODS);
  });

  it("deletes batches until one comes back short, and logs the counts", async () => {
    deleteExpiredBatch
      .mockResolvedValueOnce(success(2000))
      .mockResolvedValueOnce(success(2000))
      .mockResolvedValueOnce(success(5));

    await service.run();

    expect(deleteExpiredBatch).toHaveBeenCalledTimes(3);
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "notification-retention", deleted: 4005, batches: 3 }),
    );
    expect(warnSpy).not.toHaveBeenCalled();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("skips the run when another task holds the lock, and reports nothing", async () => {
    withRetentionLock.mockResolvedValue(success({ ran: false }));

    await service.run();

    expect(deleteExpiredBatch).not.toHaveBeenCalled();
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

  it("reports a failed lock once, and deletes nothing", async () => {
    const error = AppError.repositoryError("connection refused");
    withRetentionLock.mockResolvedValue(failure(error));

    await expect(service.run()).resolves.toBeUndefined();

    expect(deleteExpiredBatch).not.toHaveBeenCalled();
    expectReportedOnce(error, "lock");
  });

  it("stops at a failed batch and reports the delete once", async () => {
    const error = AppError.repositoryError("connection reset");
    deleteExpiredBatch.mockResolvedValueOnce(success(2000)).mockResolvedValueOnce(failure(error));

    await expect(service.run()).resolves.toBeUndefined();

    expect(deleteExpiredBatch).toHaveBeenCalledTimes(2);
    expect(withRetentionLock).toHaveBeenCalledTimes(1);
    expectReportedOnce(error, "delete");
  });

  it("reports the lock once when its transaction fails to end after the batches", async () => {
    const error = AppError.repositoryError("connection gone");
    withRetentionLock.mockImplementation(async (work: () => Promise<unknown>) => {
      await work();
      return failure(error);
    });

    await expect(service.run()).resolves.toBeUndefined();

    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ deleted: 0, batches: 1 }));
    expectReportedOnce(error, "lock");
  });

  it("keeps the periods the page states: read notifications are kept for 90 days, unread ones for a year", () => {
    expect(READ_RETENTION_DAYS).toBe(90);
    expect(RETENTION_DAYS).toBe(365);
  });
});
