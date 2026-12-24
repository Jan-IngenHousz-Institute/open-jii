import { Injectable, Logger } from "@nestjs/common";

import { zCalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { IotDeviceDto } from "../../../core/models/iot-device.model";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

/**
 * Marks a device as a bench reference, a unit the lab calibrates others against, or removes
 * the mark. Marking a marked device keeps who set the mark first and when.
 */
@Injectable()
export class SetIotDeviceBenchReferenceUseCase {
  private readonly logger = new Logger(SetIotDeviceBenchReferenceUseCase.name);

  constructor(private readonly deviceRepository: IotDeviceRepository) {}

  async execute(deviceId: string, userId: string, marked: boolean): Promise<Result<IotDeviceDto>> {
    this.logger.log({
      msg: marked
        ? "Marking device as a bench reference"
        : "Removing a device's bench reference mark",
      operation: "setIotDeviceBenchReference",
      deviceId,
      userId,
    });

    const deviceResult = await this.deviceRepository.findById(deviceId);
    if (deviceResult.isFailure()) {
      return failure(deviceResult.error);
    }
    const device = deviceResult.value;
    if (!device) {
      return failure(
        AppError.notFound(
          `IotDevice with ID ${deviceId} not found`,
          ErrorCodes.IOT_DEVICE_NOT_FOUND,
        ),
      );
    }

    const isCalibrationFamily = zCalibrationFamily.safeParse(device.deviceType).success;
    if (!isCalibrationFamily) {
      return failure(
        AppError.badRequest(
          `A ${device.deviceType} device cannot be calibrated, so it cannot be a bench reference`,
        ),
      );
    }

    const isMarked = device.benchReferenceAt !== null;
    if (isMarked === marked) {
      return success(device);
    }

    const updateResult = await this.deviceRepository.transaction((tx) =>
      this.deviceRepository.update(tx, deviceId, {
        benchReferenceAt: marked ? new Date() : null,
        benchReferenceBy: marked ? userId : null,
      }),
    );
    if (updateResult.isFailure() || !updateResult.value) {
      return updateResult.isFailure()
        ? failure(updateResult.error)
        : failure(
            AppError.internal(
              "Failed to persist the bench reference mark",
              ErrorCodes.IOT_DEVICE_BENCH_REFERENCE_FAILED,
            ),
          );
    }

    return success(updateResult.value);
  }
}
