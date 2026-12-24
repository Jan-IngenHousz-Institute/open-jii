import { Injectable } from "@nestjs/common";

import { blocksInForce } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import type {
  ActiveCalibrationBlockDto,
  ActiveDeviceCalibrationDto,
  DeviceCalibrationSummaryDto,
} from "../../../core/models/iot-calibration.model";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";

/**
 * What the device is running on, assembled from the newest approval per block.
 *
 * A bench session need not produce every block: one procedure may calibrate the PAR line
 * while another calibrates the spectral channels, and a block whose fit was rejected is
 * simply absent. Reading the newest approval alone would therefore report that the device
 * had lost coefficients it is demonstrably still holding.
 */

@Injectable()
export class GetActiveDeviceCalibrationUseCase {
  constructor(private readonly runRepository: IotCalibrationRunRepository) {}

  async execute(deviceId: string): Promise<Result<ActiveDeviceCalibrationDto | null>> {
    const history = await this.runRepository.listCalibrationSummariesByDevice(deviceId);
    if (history.isFailure()) {
      return failure(history.error);
    }
    if (history.value.length === 0) {
      return success(null);
    }

    return success({ deviceId, blocks: this.newestBlockPerName(history.value) });
  }

  /** Each block name is in force in one approval at most, so no entry is ever overwritten. */
  private newestBlockPerName(
    history: DeviceCalibrationSummaryDto[],
  ): Record<string, ActiveCalibrationBlockDto> {
    const inForce: Record<string, ActiveCalibrationBlockDto> = {};

    for (const calibration of history) {
      for (const [name, block] of Object.entries(blocksInForce(calibration))) {
        inForce[name] = {
          coefficients: block.coefficients,
          fit: block.fit,
          quality: block.quality,
          calibrationId: calibration.id,
          runId: calibration.runId,
          validFrom: calibration.validFrom,
          // Approving and writing are separate events, and the write is recorded per
          // block, so each block carries whether it actually reached the device. The
          // calibration's own time waits for every block, which a block in force need not.
          writtenToDeviceAt: calibration.blockWrittenAt[name],
          writeResult: calibration.writeResults?.[name] ?? null,
        };
      }
    }

    return inForce;
  }
}
