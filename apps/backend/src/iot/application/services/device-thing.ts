import { Inject, Injectable, Logger } from "@nestjs/common";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../common/utils/fp-utils";
import type { IotDeviceDto } from "../../core/models/iot-device.model";
import { AWS_PORT } from "../../core/ports/aws.port";
import type { AwsPort } from "../../core/ports/aws.port";
import { IotDeviceRepository } from "../../core/repositories/iot-device.repository";

@Injectable()
export class DeviceThingService {
  private readonly logger = new Logger(DeviceThingService.name);

  constructor(
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly deviceRepository: IotDeviceRepository,
  ) {}

  async ensureThing(device: IotDeviceDto): Promise<Result<IotDeviceDto>> {
    const claimed = await this.deviceRepository.transaction(async (tx) => {
      const current = await this.deviceRepository.findByIdForUpdate(tx, device.id);
      if (!current) {
        throw AppError.notFound(
          `IotDevice with ID ${device.id} not found`,
          ErrorCodes.IOT_DEVICE_NOT_FOUND,
        );
      }
      await this.deviceRepository.claimThingOperation(tx, current, "provisioning");
      return current;
    });
    if (claimed.isFailure()) {
      return failure(claimed.error);
    }

    const current = claimed.value;
    if (current.thingArn) {
      return success(current);
    }

    try {
      this.logger.log({
        msg: "Creating the AWS Thing",
        operation: "ensureThing",
        deviceId: current.id,
      });
      const thing = await this.awsPort.createThing({
        thingName: current.thingName,
        attributes: { deviceType: current.deviceType, serialNumber: current.serialNumber },
      });
      if (thing.isFailure()) {
        return failure(thing.error);
      }

      return await this.deviceRepository.transaction(async (tx) => {
        const saved = await this.deviceRepository.update(tx, current.id, {
          thingArn: thing.value.thingArn,
          thingLifecycle: null,
        });
        if (!saved) {
          throw AppError.notFound(
            `IotDevice with ID ${device.id} not found`,
            ErrorCodes.IOT_DEVICE_NOT_FOUND,
          );
        }
        return saved;
      });
    } finally {
      const released = await this.deviceRepository.releaseThingOperation(device.id, "provisioning");
      if (released.isFailure()) {
        this.logger.error({
          msg: "Could not release the AWS Thing provisioning claim",
          deviceId: device.id,
          error: released.error,
        });
      }
    }
  }
}
