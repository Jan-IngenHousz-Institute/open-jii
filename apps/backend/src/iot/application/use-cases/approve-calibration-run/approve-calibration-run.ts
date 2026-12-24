import { Injectable, Logger } from "@nestjs/common";

import {
  appliedCalibrationBlocks,
  hasComputedBlock,
  validateCalibrationBlocks,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type { DeviceCalibrationDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { CalibrationRunNotifier } from "../../services/calibration-run-notifier";

/**
 * Nothing a script produced takes effect until someone with device manage rights
 * approves it; approval supersedes the active calibration in one transaction.
 */
@Injectable()
export class ApproveCalibrationRunUseCase {
  private readonly logger = new Logger(ApproveCalibrationRunUseCase.name);

  constructor(
    private readonly runRepository: IotCalibrationRunRepository,
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly authz: AuthorizationService,
    private readonly notifier: CalibrationRunNotifier,
  ) {}

  async execute(runId: string, userId: string): Promise<Result<DeviceCalibrationDto>> {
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
      action: DEVICE_ACTION_ACCESS.approveCalibration.access,
    });
    if (!decision.allow) {
      return failure(AppError.forbidden("Approving a calibration requires device manage rights"));
    }

    if (run.value.status !== "computed" || !run.value.blocks) {
      return this.earlierApproval(
        runId,
        userId,
        AppError.badRequest("Only a computed run can be approved"),
      );
    }

    const definition = await this.definitionRepository.findById(run.value.definitionId);
    if (definition.isFailure()) {
      return failure(definition.error);
    }
    if (!definition.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    // A test run tried a draft that may still change, so nothing may rely on it.
    const versionId = run.value.definitionVersionId;
    const isTestRun = versionId === null;
    if (isTestRun) {
      return failure(
        AppError.reason(
          "A test run of a draft calibration cannot be approved",
          "TEST_RUN_NOT_APPROVABLE",
          { definitionName: definition.value.name },
        ),
      );
    }

    // Re-validated at the gate against the version the run ran, not a newer one released or
    // drafted since: its bounds are what a coefficient is about to be trusted against.
    const version = await this.definitionRepository.findVersionById(versionId);
    if (version.isFailure()) {
      return failure(version.error);
    }
    if (!version.value) {
      return failure(AppError.notFound("Calibration version not found"));
    }

    const violations = validateCalibrationBlocks(run.value.blocks, version.value.outputSchema);
    if (violations.length > 0) {
      return failure(
        AppError.reason(
          `Run blocks fail the output schema: ${violations.map(({ message }) => message).join("; ")}`,
          "OUTPUT_SCHEMA_FAILED",
          { checks: violations },
        ),
      );
    }

    if (!hasComputedBlock(run.value.blocks)) {
      return failure(AppError.badRequest("This run produced no coefficients to apply"));
    }

    // Only computed blocks are applied; rejected and skipped ones stay on the run.
    const applied = appliedCalibrationBlocks(run.value.blocks);

    this.logger.log({
      msg: "Approving calibration run",
      operation: "approveCalibrationRun",
      runId,
      deviceId: run.value.deviceId,
      userId,
    });

    const approved = await this.runRepository.approve(runId, run.value.deviceId, applied, userId);
    if (approved.isFailure()) {
      return this.earlierApproval(runId, userId, approved.error);
    }
    await this.notifier.runReviewed("approveCalibrationRun", "approved", run.value, userId);
    return success(approved.value);
  }

  /**
   * A reviewer whose answer was lost approves again, and is answered with what their approval
   * applied. Anybody else's decision, or a rejection, leaves the refusal standing.
   */
  private async earlierApproval(
    runId: string,
    userId: string,
    refusal: AppError,
  ): Promise<Result<DeviceCalibrationDto>> {
    const earlier = await this.runRepository.findCalibrationApprovedBy(runId, userId);
    if (earlier.isFailure()) {
      return failure(earlier.error);
    }
    return earlier.value ? success(earlier.value) : failure(refusal);
  }
}
