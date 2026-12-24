import { Injectable, Logger } from "@nestjs/common";

import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type { CalibrationRunWithVersionDto } from "../../../core/models/iot-calibration.model";
import {
  IotCalibrationRunRepository,
  REJECTABLE_STATUSES,
} from "../../../core/repositories/iot-calibration-run.repository";
import { CalibrationRunNotifier } from "../../services/calibration-run-notifier";

const rejectable: ReadonlySet<string> = new Set(REJECTABLE_STATUSES);

@Injectable()
export class RejectCalibrationRunUseCase {
  private readonly logger = new Logger(RejectCalibrationRunUseCase.name);

  constructor(
    private readonly runRepository: IotCalibrationRunRepository,
    private readonly authz: AuthorizationService,
    private readonly notifier: CalibrationRunNotifier,
  ) {}

  async execute(runId: string, userId: string): Promise<Result<CalibrationRunWithVersionDto>> {
    const run = await this.runRepository.findById(runId);
    if (run.isFailure()) {
      return failure(run.error);
    }
    if (!run.value) {
      return failure(AppError.notFound("Calibration run not found"));
    }

    const decision = await this.authz.can(userId, {
      resourceType: "device",
      resourceId: run.value.deviceId,
      action: DEVICE_ACTION_ACCESS.rejectCalibration.access,
    });
    if (!decision.allow) {
      return failure(AppError.forbidden("Rejecting a calibration requires device manage rights"));
    }

    // A failed run has no other way to a terminal state; one still computing settles on its own.
    if (!rejectable.has(run.value.status)) {
      return this.earlierRejection(
        runId,
        userId,
        AppError.badRequest("Only a computed or failed run can be rejected"),
      );
    }

    this.logger.log({
      msg: "Rejecting calibration run",
      operation: "rejectCalibrationRun",
      runId,
      deviceId: run.value.deviceId,
      userId,
    });

    const rejected = await this.runRepository.reject(runId, userId);
    if (rejected.isFailure()) {
      return this.earlierRejection(runId, userId, rejected.error);
    }
    await this.notifier.runReviewed("rejectCalibrationRun", "rejected", run.value, userId);
    return success(rejected.value);
  }

  /**
   * A reviewer whose answer was lost rejects again, and is answered with the run they rejected.
   * Anybody else's decision, or an approval, leaves the refusal standing.
   */
  private async earlierRejection(
    runId: string,
    userId: string,
    refusal: AppError,
  ): Promise<Result<CalibrationRunWithVersionDto>> {
    const run = await this.runRepository.findById(runId);
    if (run.isFailure()) {
      return failure(run.error);
    }
    const isOwnRejection = run.value?.status === "rejected" && run.value.reviewedBy === userId;
    return run.value && isOwnRejection ? success(run.value) : failure(refusal);
  }
}
