import { Injectable, Logger } from "@nestjs/common";

import {
  hasComputedBlock,
  validateCalibrationBlocks,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CreateExternalCalibrationRunBody } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type {
  CalibrationDefinitionVersionDto,
  CalibrationRunWithVersionDto,
} from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { CalibrationRunNotifier } from "../../services/calibration-run-notifier";
import { CalibrationSubjectResolver } from "../../services/calibration-subject-resolver";

/**
 * A bench tool submits blocks it computed itself; they are re-validated against the
 * definition so an external run reaches review with the same guarantees as a computed one.
 *
 * The firmware range is not applied here, on purpose. It guards the platform's own
 * capture, where firmware outside it answers commands with numbers that look like
 * readings; a bench tool drove the device with its own drivers, and a historical run
 * predates any range. The input source records which path a run took, and approval is
 * the gate on both.
 */
@Injectable()
export class CreateExternalCalibrationRunUseCase {
  private readonly logger = new Logger(CreateExternalCalibrationRunUseCase.name);

  constructor(
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly runRepository: IotCalibrationRunRepository,
    private readonly notifier: CalibrationRunNotifier,
    private readonly subjectResolver: CalibrationSubjectResolver,
  ) {}

  async execute(
    body: CreateExternalCalibrationRunBody,
    userId: string,
  ): Promise<Result<CalibrationRunWithVersionDto>> {
    this.logger.log({
      msg: "Recording external calibration run",
      operation: "createExternalCalibrationRun",
      deviceId: body.deviceId,
      definitionId: body.definitionId,
      userId,
    });

    const subject = await this.subjectResolver.forRun({
      deviceId: body.deviceId,
      definitionId: body.definitionId,
      userId,
      unreadableMessage: "Recording a calibration requires read access to it",
    });
    if (subject.isFailure()) {
      return failure(subject.error);
    }

    const release = await this.recordedVersion(body.definitionId, body.definitionVersion);
    if (release.isFailure()) {
      return failure(release.error);
    }

    const outputSchema = release.value?.outputSchema ?? subject.value.definition.outputSchema;
    const violations = validateCalibrationBlocks(body.blocks, outputSchema);
    if (violations.length > 0) {
      return failure(
        AppError.reason(
          `Submitted blocks failed validation: ${violations.map(({ message }) => message).join("; ")}`,
          "OUTPUT_SCHEMA_FAILED",
          { checks: violations },
        ),
      );
    }
    if (!hasComputedBlock(body.blocks)) {
      return failure(AppError.badRequest("No submitted block produced coefficients"));
    }

    const run = await this.runRepository.create({
      definitionId: body.definitionId,
      definitionVersionId: release.value?.id ?? null,
      deviceId: body.deviceId,
      requestedBy: userId,
      inputSource: "external_bench",
      status: "computed",
      blocks: body.blocks,
      payload: body.payload,
      params: body.params,
      preInfo: body.preInfo,
      postInfo: body.postInfo,
      firmwareVersion: body.firmwareVersion,
      sittingId: body.sittingId,
      finishedAt: new Date(),
    });
    if (run.isFailure()) {
      return failure(run.error);
    }

    const isTestRun = run.value.definitionVersionId === null;
    if (!isTestRun) {
      await this.notifier.runAwaitingApproval("createExternalCalibrationRun", run.value);
    }
    return success(run.value);
  }

  /**
   * The version the submission names, or else the latest released one: a bench tool works from
   * released calibrations, so an open draft leaves its runs approvable. Null, a test run, only
   * while nothing was ever released.
   */
  private async recordedVersion(
    definitionId: string,
    version: number | undefined,
  ): Promise<Result<CalibrationDefinitionVersionDto | null>> {
    if (version !== undefined) {
      const release = await this.definitionRepository.findRelease(definitionId, version);
      if (release.isFailure()) {
        return failure(release.error);
      }
      if (!release.value) {
        return failure(
          AppError.badRequest(`Version ${version} of this calibration is not released`),
        );
      }
      return success(release.value);
    }

    const latest = await this.definitionRepository.findLatestReleasedVersion(definitionId);
    if (latest.isFailure()) {
      return failure(latest.error);
    }
    if (latest.value === null) {
      return success(null);
    }
    return this.definitionRepository.findRelease(definitionId, latest.value);
  }
}
