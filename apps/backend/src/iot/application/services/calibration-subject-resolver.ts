import { Injectable } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import { serialsMatch } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { isComparableSerial } from "@repo/api/domains/iot/iot.schema";

import { AuthorizationService } from "../../../authorization/authorization.service";
import { Result, failure, success, AppError } from "../../../common/utils/fp-utils";
import type { CalibrationDefinitionDto } from "../../core/models/iot-calibration.model";
import type { IotDeviceDto } from "../../core/models/iot-device.model";
import { IotCalibrationDefinitionRepository } from "../../core/repositories/iot-calibration-definition.repository";
import { IotDeviceRepository } from "../../core/repositories/iot-device.repository";

export interface CalibrationSubject {
  definition: CalibrationDefinitionDto;
  device: IotDeviceDto;
}

interface RunSubjectRequest {
  deviceId: string;
  definitionId: string;
  userId: string;
  /** What a caller who may not read the calibration is told. */
  unreadableMessage: string;
}

/** The calibration a run names and the device it calibrates, held to the rules every run meets. */
@Injectable()
export class CalibrationSubjectResolver {
  constructor(
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly authz: AuthorizationService,
  ) {}

  async forRun({
    deviceId,
    definitionId,
    userId,
    unreadableMessage,
  }: RunSubjectRequest): Promise<Result<CalibrationSubject>> {
    const definition = await this.definitionRepository.findById(definitionId);
    if (definition.isFailure()) {
      return failure(definition.error);
    }
    if (!definition.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    // The route guard authorizes the device; the definition is named in the
    // body, so a run of one the caller cannot read is refused here.
    const readable = await this.authz.can(userId, {
      resourceType: "calibration_definition",
      resourceId: definitionId,
      action: "read",
    });
    if (!readable.allow) {
      return failure(AppError.forbidden(unreadableMessage));
    }

    const found = await this.deviceRepository.findById(deviceId);
    if (found.isFailure()) {
      return failure(found.error);
    }
    const device = found.value;
    if (!device) {
      return failure(AppError.notFound("Device not found"));
    }
    if (device.deviceType !== definition.value.family) {
      return failure(
        AppError.badRequest(
          `Definition targets family "${definition.value.family}" but the device is a "${device.deviceType}"`,
        ),
      );
    }

    const isBenchReference = device.benchReferenceAt !== null;
    if (isBenchReference) {
      return failure(
        AppError.reason(
          `Device "${device.serialNumber}" is marked as a bench reference and cannot be calibrated`,
          "BENCH_REFERENCE",
          { deviceSerial: device.serialNumber },
          StatusCodes.CONFLICT,
        ),
      );
    }

    return success({ definition: definition.value, device });
  }

  /**
   * The unit on the port said who it is, and another unit than the device is refused. A unit
   * that said nothing, or a device registered under a serial no unit reports, passes.
   */
  holdUnitToDevice(
    { serialNumber, deviceType }: Pick<IotDeviceDto, "serialNumber" | "deviceType">,
    reportedSerial: string | undefined,
  ): Result<void> {
    const isAnotherUnit =
      reportedSerial !== undefined &&
      isComparableSerial(serialNumber, deviceType) &&
      !serialsMatch(reportedSerial, serialNumber, deviceType);
    if (!isAnotherUnit) {
      return success(undefined);
    }

    return failure(
      AppError.reason(
        `The connected device reports serial "${reportedSerial}", not this device's "${serialNumber}"`,
        "UNIT_MISMATCH",
        { deviceSerial: serialNumber, reportedSerial },
      ),
    );
  }
}
