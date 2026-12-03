import { Injectable, Logger } from "@nestjs/common";

import { canonicalDeviceSerial } from "@repo/api/domains/iot/device-identity";
import type { RegisterIotDeviceBody } from "@repo/api/domains/iot/iot.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { IotDeviceDto } from "../../../core/models/iot-device.model";
import { buildThingName, MAX_THING_NAME_LENGTH } from "../../../core/models/thing-name";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { DeviceThingService } from "../../services/device-thing.ts";

export type RegisteredIotDeviceDto = IotDeviceDto & {
  provisioningStatus: "provisioned" | "pending";
};

@Injectable()
export class RegisterIotDeviceUseCase {
  private readonly logger = new Logger(RegisterIotDeviceUseCase.name);

  constructor(
    private readonly deviceThingService: DeviceThingService,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
  ) {}

  async execute(
    body: RegisterIotDeviceBody,
    userId: string,
    targetOrganizationId?: string | null,
  ): Promise<Result<RegisteredIotDeviceDto>> {
    this.logger.log({
      msg: "Registering device",
      operation: "registerIotDevice",
      userId,
      serialNumber: body.serialNumber,
    });

    const serialNumber = canonicalDeviceSerial(body.serialNumber);
    const thingName = buildThingName(body.deviceType, serialNumber);
    if (thingName.length > MAX_THING_NAME_LENGTH) {
      return failure(AppError.badRequest("The derived AWS Thing name exceeds 128 characters"));
    }

    const existing = await this.deviceRepository.findBySerialNumber(serialNumber);
    if (existing.isFailure()) {
      return failure(existing.error);
    }
    if (existing.value) {
      return failure(
        AppError.conflict(
          `A device with serial number ${body.serialNumber} is already registered`,
          ErrorCodes.IOT_DEVICE_ALREADY_EXISTS,
        ),
      );
    }

    const createResult = await this.deviceRepository.transaction(async (tx) => {
      const device = await this.deviceRepository.create(
        tx,
        {
          thingName,
          thingArn: null,
          serialNumber,
          name: body.name ?? null,
          deviceType: body.deviceType,
        },
        userId,
        targetOrganizationId,
      );
      await this.outboxRepository.owe(tx, [
        { recordType: "device", recordId: device.id, experimentId: null },
      ]);
      return device;
    });

    if (createResult.isFailure()) {
      return failure(createResult.error);
    }

    this.outboxWorker.nudge();
    const provisioned = await this.deviceThingService.ensureThing(createResult.value);
    if (provisioned.isFailure()) {
      this.logger.warn({
        msg: "Device registered with AWS Thing provisioning pending",
        deviceId: createResult.value.id,
        errorCode: provisioned.error.code,
      });
      return success({ ...createResult.value, provisioningStatus: "pending" });
    }
    return success({ ...provisioned.value, provisioningStatus: "provisioned" });
  }
}
