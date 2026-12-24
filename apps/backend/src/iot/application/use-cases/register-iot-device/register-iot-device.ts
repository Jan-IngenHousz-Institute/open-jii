import { Injectable, Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import type { RegisterIotDeviceBody } from "@repo/api/domains/iot/iot.schema";

import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { IotDeviceDto } from "../../../core/models/iot-device.model";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

/**
 * Registers a device under the thing name it will have. The thing itself is created when
 * credentials are first issued, so registering needs no cloud.
 */
@Injectable()
export class RegisterIotDeviceUseCase {
  private readonly logger = new Logger(RegisterIotDeviceUseCase.name);

  constructor(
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

    const existing = await this.deviceRepository.findHolderOfSerial(
      body.serialNumber,
      body.deviceType,
    );
    if (existing.isFailure()) {
      return failure(existing.error);
    }
    if (existing.value) {
      return this.refuseRegisteredSerial(
        existing.value,
        body.serialNumber,
        userId,
        targetOrganizationId,
      );
    }

    const createResult = await this.deviceRepository.transaction(async (tx) => {
      const device = await this.deviceRepository.create(
        tx,
        {
          thingName: this.buildThingName(body.deviceType, body.serialNumber),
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
    return success(createResult.value);
  }

  // A device held in another organization is refused without naming that organization or
  // anyone in it; the caller learns only that its owner has to move it.
  private async refuseRegisteredSerial(
    device: IotDeviceDto,
    serialNumber: string,
    userId: string,
    targetOrganizationId: string | null | undefined,
  ): Promise<Result<IotDeviceDto>> {
    const organization = await this.deviceRepository.registrationOrganization(
      userId,
      targetOrganizationId,
    );
    if (organization.isFailure()) {
      return failure(organization.error);
    }

    const isHeldElsewhere = device.organizationId !== organization.value;
    if (isHeldElsewhere) {
      return failure(
        AppError.reason(
          `A device with serial number ${serialNumber} is registered to another organization. Ask its owner to move it.`,
          "SERIAL_IN_OTHER_ORGANIZATION",
          { serialNumber },
          StatusCodes.CONFLICT,
        ),
      );
    }

    return failure(
      AppError.reason(
        `A device with serial number ${serialNumber} is already registered in this organization`,
        "SERIAL_ALREADY_REGISTERED",
        { serialNumber },
        StatusCodes.CONFLICT,
      ),
    );
  }

  // AWS IoT thing names allow [a-zA-Z0-9:_-]; sanitise so MAC-style serials are safe.
  private buildThingName(deviceType: string, serialNumber: string): string {
    const safeType = deviceType.replace(/[^a-zA-Z0-9:_-]/g, "-");
    const safeSerial = serialNumber.replace(/[^a-zA-Z0-9:_-]/g, "-");
    return `${safeType}_${safeSerial}`;
  }
}
