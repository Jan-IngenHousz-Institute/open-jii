import { Injectable, Logger } from "@nestjs/common";

import type { UpdateIotDeviceBody } from "@repo/api/domains/iot/iot.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { IotDeviceDto } from "../../../core/models/iot-device.model";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

@Injectable()
export class UpdateIotDeviceUseCase {
  private readonly logger = new Logger(UpdateIotDeviceUseCase.name);

  constructor(private readonly deviceRepository: IotDeviceRepository) {}

  async execute(
    deviceId: string,
    body: UpdateIotDeviceBody,
    userId: string,
  ): Promise<Result<IotDeviceDto>> {
    this.logger.log({ msg: "Renaming device", operation: "updateIotDevice", deviceId, userId });

    const result = await this.deviceRepository.rename(deviceId, body.name);
    if (result.isFailure()) {
      return failure(result.error);
    }
    if (!result.value) {
      return failure(
        AppError.notFound(
          `IotDevice with ID ${deviceId} not found`,
          ErrorCodes.IOT_DEVICE_NOT_FOUND,
        ),
      );
    }

    return success(result.value);
  }
}
