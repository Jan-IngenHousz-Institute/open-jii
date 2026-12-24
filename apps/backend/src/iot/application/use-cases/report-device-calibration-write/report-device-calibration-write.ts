import { Injectable, Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import { verificationSeriesIssue } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { serialsMatch } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { ReportDeviceCalibrationWriteBody } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";
import { isComparableSerial } from "@repo/api/domains/iot/iot.schema";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type {
  CalibrationRunDto,
  DeviceCalibrationDto,
} from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

/** Addressed to the applied row so a concurrent approval cannot get another run's write recorded on it. */
@Injectable()
export class ReportDeviceCalibrationWriteUseCase {
  private readonly logger = new Logger(ReportDeviceCalibrationWriteUseCase.name);

  constructor(
    private readonly runRepository: IotCalibrationRunRepository,
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly authz: AuthorizationService,
  ) {}

  async execute(
    body: ReportDeviceCalibrationWriteBody,
    userId: string,
  ): Promise<Result<DeviceCalibrationDto>> {
    const {
      calibrationId,
      writeId,
      writeResults,
      exchanges,
      postInfo,
      verification,
      reportedSerial,
    } = body;
    const calibration = await this.runRepository.findCalibrationById(calibrationId);
    if (calibration.isFailure()) {
      return failure(calibration.error);
    }
    if (!calibration.value) {
      return failure(AppError.notFound("Device calibration not found"));
    }
    const applied = calibration.value;

    const decision = await this.authz.can(userId, {
      resourceType: "device",
      resourceId: applied.deviceId,
      action: DEVICE_ACTION_ACCESS.writeCalibration.access,
    });
    if (!decision.allow) {
      return failure(AppError.forbidden("Reporting a write requires device manage rights"));
    }

    const run = await this.runRepository.findById(applied.runId);
    if (run.isFailure()) {
      return failure(run.error);
    }
    if (!run.value) {
      return failure(AppError.notFound("Calibration run not found"));
    }

    // The write is checked against the calibration's own procedure, which someone who
    // cannot read it never saw.
    const readable = await this.authz.can(userId, {
      resourceType: "calibration_definition",
      resourceId: run.value.definitionId,
      action: "read",
    });
    if (!readable.allow) {
      return failure(
        AppError.forbidden("Recording a calibration write requires read access to it"),
      );
    }

    // The device runs on the approval that replaced this one; writing it now would put
    // coefficients on the unit that its record no longer holds in force.
    if (applied.supersededAt !== null) {
      return failure(
        AppError.reason(
          "A later approval on this device superseded this calibration",
          "CALIBRATION_SUPERSEDED",
          { supersededAt: applied.supersededAt.toISOString() },
          StatusCodes.CONFLICT,
        ),
      );
    }

    // The unit that took the write said who it is; a write onto another unit is not this
    // device's calibration, however the session was addressed.
    if (reportedSerial !== undefined) {
      const mismatch = await this.serialMismatch(applied.deviceId, reportedSerial);
      if (mismatch.isFailure()) {
        return failure(mismatch.error);
      }
    }

    this.logger.log({
      msg: "Recording device calibration write",
      operation: "reportDeviceCalibrationWrite",
      calibrationId,
      deviceId: applied.deviceId,
      blocks: Object.keys(writeResults),
      verificationSeries: Object.keys(verification ?? {}),
      userId,
    });

    // Only blocks this calibration applied; anything else was written without approval.
    const reported = [...Object.keys(writeResults), ...Object.keys(exchanges)];
    const unknown = [...new Set(reported)].filter((name) => !(name in applied.blocks));
    if (unknown.length > 0) {
      return failure(
        AppError.badRequest(
          `Write results name blocks this calibration did not apply: ${unknown.join(", ")}`,
        ),
      );
    }

    if (verification) {
      const verificationIssue = await this.checkVerificationSeries(run.value, verification);
      if (verificationIssue.isFailure()) {
        return failure(verificationIssue.error);
      }
    }

    const updated = await this.runRepository.markWritten(calibrationId, {
      writeId,
      reportedBy: userId,
      writeResults,
      exchanges,
      postInfo,
      verification,
      reportedSerial,
    });
    if (updated.isFailure()) {
      return failure(updated.error);
    }
    return success(updated.value);
  }

  /** Only series the verify phase of the version the run ran produces; anything else is not its check. */
  private async checkVerificationSeries(
    run: CalibrationRunDto,
    verification: NonNullable<ReportDeviceCalibrationWriteBody["verification"]>,
  ): Promise<Result<void>> {
    const versionId = run.definitionVersionId;
    if (versionId === null) {
      return failure(AppError.badRequest("A test run is never written to a device"));
    }
    const version = await this.definitionRepository.findVersionById(versionId);
    if (version.isFailure()) {
      return failure(version.error);
    }
    if (!version.value) {
      return failure(AppError.notFound("Calibration version not found"));
    }

    const issue = verificationSeriesIssue(version.value.captureProcedure, verification);
    if (issue) {
      return failure(AppError.badRequest(issue));
    }
    return success(undefined);
  }

  private async serialMismatch(deviceId: string, reportedSerial: string): Promise<Result<void>> {
    const device = await this.deviceRepository.findById(deviceId);
    if (device.isFailure()) {
      return failure(device.error);
    }
    if (!device.value) {
      return failure(AppError.notFound("Device not found"));
    }
    const { serialNumber, deviceType } = device.value;
    if (
      isComparableSerial(serialNumber, deviceType) &&
      !serialsMatch(reportedSerial, serialNumber, deviceType)
    ) {
      return failure(
        AppError.reason(
          `The connected device reports serial "${reportedSerial}", not this device's "${serialNumber}"`,
          "UNIT_MISMATCH",
          { deviceSerial: serialNumber, reportedSerial },
        ),
      );
    }
    return success(undefined);
  }
}
