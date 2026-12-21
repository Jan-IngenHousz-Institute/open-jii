import { Injectable, Logger } from "@nestjs/common";

import type { LookupIotDeviceQuery } from "@repo/api/domains/iot/iot.schema";

import { Result } from "../../../../common/utils/fp-utils";
import { IotDeviceDto } from "../../../core/models/iot-device.model";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

/**
 * Finds a unit by the family and serial it reports. A device the caller cannot see reads as
 * none, so the answer never says that another organization holds the unit.
 */
@Injectable()
export class LookupIotDeviceUseCase {
  private readonly logger = new Logger(LookupIotDeviceUseCase.name);

  constructor(private readonly deviceRepository: IotDeviceRepository) {}

  async execute(query: LookupIotDeviceQuery, userId: string): Promise<Result<IotDeviceDto | null>> {
    this.logger.log({
      msg: "Looking up device",
      operation: "lookupIotDevice",
      userId,
      deviceType: query.deviceType,
      serialNumber: query.serialNumber,
    });

    return this.deviceRepository.findVisibleByFamilyAndSerial(
      userId,
      query.deviceType,
      query.serialNumber,
    );
  }
}
