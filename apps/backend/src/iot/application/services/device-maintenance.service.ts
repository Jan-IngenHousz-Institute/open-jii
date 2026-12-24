import { Inject, Injectable, Logger } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cron, CronExpression } from "@nestjs/schedule";

import type { DeviceMaintenanceMode } from "../../../common/config/iot.config";
import { ErrorCodes } from "../../../common/utils/error-codes";
import { Failure } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../core/ports/analytics.port";
import { ScheduledTaskLeaseRepository } from "../../core/repositories/scheduled-task-lease.repository";
import type { TaskLease } from "../../core/repositories/scheduled-task-lease.repository";
import { DEVICE_MAINTENANCE_STEPS } from "./device-maintenance-step";
import type { DeviceMaintenanceChange, DeviceMaintenanceStep } from "./device-maintenance-step";

export const DEVICE_MAINTENANCE = "device-maintenance";

/** Renewed before every change, so it only has to outlast one step's listing or one change. */
export const DEVICE_MAINTENANCE_LEASE_MS = 5 * 60_000;

/**
 * Repairs and tidies devices' records in AWS once a day, one step at a time. Every copy of the
 * backend fires the schedule, and the lease lets one of them work.
 */
@Injectable()
export class DeviceMaintenanceService implements OnApplicationShutdown {
  private readonly logger = new Logger(DeviceMaintenanceService.name);
  private running: Promise<void> | null = null;
  private stopping = false;

  constructor(
    @Inject(DEVICE_MAINTENANCE_STEPS)
    private readonly steps: DeviceMaintenanceStep[],
    private readonly leases: ScheduledTaskLeaseRepository,
    private readonly configService: ConfigService,
    @Inject(ANALYTICS_PORT)
    private readonly analyticsPort: AnalyticsPort,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_4AM, { name: DEVICE_MAINTENANCE, timeZone: "UTC" })
  async runOnSchedule(): Promise<void> {
    this.running = this.run();
    await this.running;
  }

  /** Lets the change under way finish, and starts no other. */
  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    await this.running;
  }

  async run(): Promise<void> {
    const lease = await this.leases.claim(DEVICE_MAINTENANCE, DEVICE_MAINTENANCE_LEASE_MS);
    if (lease.isFailure()) {
      this.reportFailure("lease", lease.error);
      return;
    }
    if (lease.value === null) {
      this.logger.log({
        msg: "Device maintenance skipped: another copy of the backend is running it",
        operation: DEVICE_MAINTENANCE,
      });
      return;
    }

    for (const step of this.steps) {
      const mayContinue = await this.runStep(step, lease.value);
      if (!mayContinue) {
        return;
      }
    }
  }

  /** `false` when this copy must leave the rest of the run alone. */
  private async runStep(step: DeviceMaintenanceStep, lease: TaskLease): Promise<boolean> {
    const mode = this.configService.getOrThrow<DeviceMaintenanceMode>("iot.deviceMaintenanceMode");

    const mayStart = await this.mayContinue(lease);
    if (!mayStart) {
      return false;
    }

    const changes = await this.attempt(() => step.listChanges());
    if (changes.isFailure()) {
      this.reportFailure(step.name, changes.error);
      return true;
    }

    this.logger.log({
      msg: "Device maintenance step listed what it would change",
      operation: DEVICE_MAINTENANCE,
      step: step.name,
      mode,
      wouldChange: changes.value.map(({ subject }) => subject),
    });

    return mode === "list" ? true : this.applyChanges(step, changes.value, lease);
  }

  private async applyChanges(
    step: DeviceMaintenanceStep,
    changes: DeviceMaintenanceChange[],
    lease: TaskLease,
  ): Promise<boolean> {
    const changed: string[] = [];
    const failed: string[] = [];
    let firstError: unknown;
    let mayContinue = true;

    for (const change of changes) {
      mayContinue = await this.mayContinue(lease);
      if (!mayContinue) {
        break;
      }

      const applied = await this.attempt(() => change.apply());
      if (applied.isFailure()) {
        firstError ??= applied.error;
        failed.push(change.subject);
      } else if (applied.value) {
        changed.push(change.subject);
      }
    }

    this.logger.log({
      msg: "Device maintenance step applied its changes",
      operation: DEVICE_MAINTENANCE,
      step: step.name,
      changed,
    });
    if (failed.length > 0) {
      this.reportFailure(step.name, firstError, failed);
    }

    return mayContinue;
  }

  /** Renews the lease, so a copy that stalled past it stops before it changes anything else. */
  private async mayContinue(lease: TaskLease): Promise<boolean> {
    if (this.stopping) {
      this.logger.log({
        msg: "Device maintenance stopped: this copy of the backend is shutting down",
        operation: DEVICE_MAINTENANCE,
      });
      return false;
    }

    const renewed = await this.leases.renew(lease);
    if (renewed.isFailure()) {
      this.reportFailure("lease", renewed.error);
      return false;
    }
    if (!renewed.value) {
      this.logger.warn({
        msg: "Device maintenance stopped: another copy of the backend took over its lease",
        operation: DEVICE_MAINTENANCE,
      });
    }

    return renewed.value;
  }

  private async attempt<T>(work: () => Promise<Result<T>>): Promise<Result<T, unknown>> {
    try {
      return await work();
    } catch (error) {
      return new Failure(error);
    }
  }

  private reportFailure(stage: string, error: unknown, failed: string[] = []): void {
    this.logger.error({
      msg: "Device maintenance failed",
      errorCode: ErrorCodes.DEVICE_MAINTENANCE_FAILED,
      operation: DEVICE_MAINTENANCE,
      stage,
      failed,
      error,
    });
    this.analyticsPort.reportError(error, {
      operation: DEVICE_MAINTENANCE,
      stage,
      error_code: ErrorCodes.DEVICE_MAINTENANCE_FAILED,
      failed_changes: failed.length,
      $exception_fingerprint: `${DEVICE_MAINTENANCE}:${stage}`,
    });
  }
}
