import { Injectable, Logger } from "@nestjs/common";

import type { StartDeviceCredentialsWriteBody } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { DEVICE_PROFILES } from "@repo/api/domains/iot/device-profile";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure } from "../../../../common/utils/fp-utils";
import type { CredentialsActionDto } from "../../../core/models/iot-device-action.model";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

/** A retry writes the settings image the page still holds, so it issues nothing. */
@Injectable()
export class StartDeviceCredentialsWriteUseCase {
  private readonly logger = new Logger(StartDeviceCredentialsWriteUseCase.name);

  constructor(
    private readonly deviceRepository: IotDeviceRepository,
    private readonly actionRepository: IotDeviceActionRepository,
  ) {}

  async execute(
    body: StartDeviceCredentialsWriteBody,
    userId: string,
  ): Promise<Result<CredentialsActionDto>> {
    this.logger.log({
      msg: "Starting a credentials write at the bench",
      operation: "startDeviceCredentialsWrite",
      deviceId: body.deviceId,
      experimentId: body.experimentId,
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

    const takesSettingsImage = device.deviceType === "ambyte";
    if (!takesSettingsImage) {
      const productName = DEVICE_PROFILES[device.deviceType].productName ?? device.deviceType;
      return failure(
        AppError.reason(
          `A ${productName} takes no settings image`,
          "FAMILY_TAKES_NO_SETTINGS_IMAGE",
          { productName },
        ),
      );
    }

    return this.actionRepository.startCredentialsWrite({
      deviceId: device.id,
      performedBy: userId,
      written: {
        thingName: device.thingName,
        experimentId: body.experimentId,
        certificateId: device.certificateId,
      },
    });
  }
}
