import { Injectable, Logger } from "@nestjs/common";

import type { StartDeviceFlashBody } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { zFirmwareFamily } from "@repo/api/domains/iot/firmware/iot-firmware.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure } from "../../../../common/utils/fp-utils";
import type { DeviceActionDto } from "../../../core/models/iot-device-action.model";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

@Injectable()
export class StartDeviceFlashUseCase {
  private readonly logger = new Logger(StartDeviceFlashUseCase.name);

  constructor(
    private readonly deviceRepository: IotDeviceRepository,
    private readonly actionRepository: IotDeviceActionRepository,
  ) {}

  async execute(body: StartDeviceFlashBody, userId: string): Promise<Result<DeviceActionDto>> {
    this.logger.log({
      msg: "Starting a flash at the bench",
      operation: "startDeviceFlash",
      deviceId: body.deviceId,
      userId,
    });

    const deviceResult = await this.deviceRepository.findById(body.deviceId);
    if (deviceResult.isFailure()) {
      return failure(deviceResult.error);
    }
    const device = deviceResult.value;
    if (!device) {
      return failure(
        AppError.notFound(
          `IotDevice with ID ${body.deviceId} not found`,
          ErrorCodes.IOT_DEVICE_NOT_FOUND,
        ),
      );
    }

    const hasFirmwareLine = zFirmwareFamily.safeParse(device.deviceType).success;
    if (!hasFirmwareLine) {
      return failure(
        AppError.reason(
          `JII publishes no firmware for the ${device.deviceType} family`,
          "NO_FIRMWARE_FOR_FAMILY",
          { family: device.deviceType },
        ),
      );
    }

    return this.actionRepository.startFlash({
      deviceId: device.id,
      performedBy: userId,
      written: { tag: body.tag, version: body.version },
    });
  }
}
