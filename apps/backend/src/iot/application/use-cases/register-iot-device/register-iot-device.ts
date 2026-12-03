import { Injectable, Logger } from "@nestjs/common";

import type { RegisterIotDeviceBody } from "@repo/api/domains/iot/iot.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { IotDeviceDto } from "../../../core/models/iot-device.model";
import { buildThingName } from "../../../core/models/thing-name";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { DeviceThingService } from "../../services/device-thing.ts";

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
  ): Promise<Result<IotDeviceDto>> {
    this.logger.log({
      msg: "Registering device",
      operation: "registerIotDevice",
      userId,
      serialNumber: body.serialNumber,
    });

    const existing = await this.deviceRepository.findBySerialNumber(body.serialNumber);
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
          thingName: buildThingName(body.deviceType, body.serialNumber),
          thingArn: null,
          serialNumber: body.serialNumber,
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
    return this.deviceThingService.ensureThing(createResult.value);
  }
}
