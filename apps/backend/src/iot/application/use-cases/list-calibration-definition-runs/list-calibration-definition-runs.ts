import { Injectable } from "@nestjs/common";

import { Result, success } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionRunDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";

/**
 * A calibration's runs on the devices the caller's Devices page lists. That list has no
 * experiment arm, so a device the caller reads only through an experiment binding is left out,
 * and a run follows its device to whichever organization owns it now.
 */
@Injectable()
export class ListCalibrationDefinitionRunsUseCase {
  constructor(
    private readonly deviceRepository: IotDeviceRepository,
    private readonly runRepository: IotCalibrationRunRepository,
  ) {}

  async execute(
    definitionId: string,
    userId: string,
  ): Promise<Result<CalibrationDefinitionRunDto[]>> {
    const devicesResult = await this.deviceRepository.listAccessible(userId);
    if (devicesResult.isFailure()) {
      return devicesResult;
    }

    const deviceIds = devicesResult.value.map((device) => device.id);
    if (deviceIds.length === 0) {
      return success([]);
    }

    return this.runRepository.listByDefinition(definitionId, deviceIds);
  }
}
