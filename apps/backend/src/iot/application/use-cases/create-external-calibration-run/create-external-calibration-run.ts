import { Injectable, Logger } from "@nestjs/common";

import {
  hasComputedBlock,
  validateCalibrationBlocks,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CreateExternalCalibrationRunBody } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type { CalibrationRunWithVersionDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { CalibrationRunNotifier } from "../../services/calibration-run-notifier";

/**
 * A bench tool submits blocks it computed itself; they are re-validated against the
 * definition so an external run reaches review with the same guarantees as a computed one.
 *
 * The firmware floor is not applied here, on purpose. It guards the platform's own
 * capture, where older firmware answers unknown commands with numbers that look like
 * readings; a bench tool drove the device with its own drivers, and a historical run
 * predates any floor. The input source records which path a run took, and approval is
 * the gate on both.
 */
@Injectable()
export class CreateExternalCalibrationRunUseCase {
  private readonly logger = new Logger(CreateExternalCalibrationRunUseCase.name);

  constructor(
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly runRepository: IotCalibrationRunRepository,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly authz: AuthorizationService,
    private readonly notifier: CalibrationRunNotifier,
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

    const definition = await this.definitionRepository.findById(body.definitionId);
    if (definition.isFailure()) {
      return failure(definition.error);
    }
    if (!definition.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    // The route guard authorizes the device; the definition is named in the
    // body, so recording against one the caller cannot read is refused here.
    const readable = await this.authz.can(userId, {
      resourceType: "calibration_definition",
      resourceId: body.definitionId,
      action: "read",
    });
    if (!readable.allow) {
      return failure(AppError.forbidden("Recording a calibration requires read access to it"));
    }

    const device = await this.deviceRepository.findById(body.deviceId);
    if (device.isFailure()) {
      return failure(device.error);
    }
    if (!device.value) {
      return failure(AppError.notFound("Device not found"));
    }
    if (device.value.deviceType !== definition.value.family) {
      return failure(
        AppError.badRequest(
          `Definition targets family "${definition.value.family}" but the device is a "${device.value.deviceType}"`,
        ),
      );
    }

    // A run of a draft is a test run: it records no version and can never be approved.
    const release = await this.definitionRepository.findCurrentRelease(body.definitionId);
    if (release.isFailure()) {
      return failure(release.error);
    }

    const outputSchema = release.value?.outputSchema ?? definition.value.outputSchema;
    const violations = validateCalibrationBlocks(body.blocks, outputSchema);
    if (violations.length > 0) {
      return failure(
        AppError.badRequest(`Submitted blocks failed validation: ${violations.join("; ")}`),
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
}
