import { Injectable } from "@nestjs/common";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import type { DeviceCalibrationSummaryDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";

@Injectable()
export class ListDeviceCalibrationsUseCase {
  constructor(private readonly runRepository: IotCalibrationRunRepository) {}

  async execute(deviceId: string): Promise<Result<Omit<DeviceCalibrationSummaryDto, "run">[]>> {
    const history = await this.runRepository.listCalibrationSummariesByDevice(deviceId);
    if (history.isFailure()) {
      return failure(history.error);
    }

    return success(history.value.map(({ run: _run, ...calibration }) => calibration));
  }
}
