import { Injectable, Logger } from "@nestjs/common";

import {
  isMultispeqAddressPart,
  mayHoldUncomparableSerial,
} from "@repo/api/domains/iot/iot.schema";
import type { LookupIotDeviceQuery } from "@repo/api/domains/iot/iot.schema";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import { IotDeviceDto } from "../../../core/models/iot-device.model";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

export interface IotDeviceLookup {
  device: IotDeviceDto | null;
  fits?: IotDeviceDto[];
  uncomparable?: IotDeviceDto[];
}

/**
 * Finds a unit by the family and serial it reports. A device the caller cannot see reads as
 * none, so the answer never says that another organization holds the unit.
 */
@Injectable()
export class LookupIotDeviceUseCase {
  private readonly logger = new Logger(LookupIotDeviceUseCase.name);

  constructor(private readonly deviceRepository: IotDeviceRepository) {}

  async execute(query: LookupIotDeviceQuery, userId: string): Promise<Result<IotDeviceLookup>> {
    this.logger.log({
      msg: "Looking up device",
      operation: "lookupIotDevice",
      userId,
      deviceType: query.deviceType,
      serialNumber: query.serialNumber,
    });

    // Four bytes are never a registration key, so they name no device, only the ones they fit.
    const isAddressPart =
      query.deviceType === "multispeq" && isMultispeqAddressPart(query.serialNumber);
    if (isAddressPart) {
      const fits = await this.deviceRepository.findVisibleMultispeqsHoldingAddressPart(
        userId,
        query.serialNumber,
      );
      if (fits.isFailure()) {
        return failure(fits.error);
      }
      return success({ device: null, fits: fits.value });
    }

    const found = await this.deviceRepository.findVisibleByFamilyAndSerial(
      userId,
      query.deviceType,
      query.serialNumber,
    );
    if (found.isFailure()) {
      return failure(found.error);
    }

    const isMatched = found.value !== null;
    if (isMatched || !mayHoldUncomparableSerial(query.deviceType)) {
      return success({ device: found.value });
    }

    // No serial match does not clear a unit registered under one it cannot be held against.
    const uncomparable = await this.deviceRepository.findVisibleUncomparableOfFamily(
      userId,
      query.deviceType,
    );
    if (uncomparable.isFailure()) {
      return failure(uncomparable.error);
    }
    return success({ device: null, uncomparable: uncomparable.value });
  }
}
