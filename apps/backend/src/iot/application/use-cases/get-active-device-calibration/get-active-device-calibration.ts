import { Injectable } from "@nestjs/common";

import { firmwareRangeHolds } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import type {
  ActiveCalibrationBlockDto,
  ActiveDeviceCalibrationDto,
  DeviceCalibrationSummaryDto,
  ProvenFirmwareRangeDto,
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

    return success({
      deviceId,
      blocks: this.newestBlockPerName(history.value),
      benchFirmware: this.benchFirmware(history.value),
    });
  }

  /** Approvals arrive newest first, so the first sighting of a block is the one in force. */
  private newestBlockPerName(
    history: DeviceCalibrationSummaryDto[],
  ): Record<string, ActiveCalibrationBlockDto> {
    const inForce: Record<string, ActiveCalibrationBlockDto> = {};

    for (const calibration of history) {
      for (const [name, block] of Object.entries(calibration.blocks)) {
        if (name in inForce) {
          continue;
        }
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
          firmwareRange: this.madeFor(calibration),
          onDevice: this.newestOnDevice(history, name),
        };
      }
    }

    return inForce;
  }

  private newestOnDevice(
    history: DeviceCalibrationSummaryDto[],
    name: string,
  ): ActiveCalibrationBlockDto["onDevice"] {
    const written = history.find((calibration) => calibration.blockWrittenAt[name] != null);
    return written === undefined
      ? null
      : { calibrationId: written.id, firmwareRange: this.madeFor(written) };
  }

  /**
   * A bench tool's run records the latest version when it names none, and is not held to its
   * range; a run older than the versions took the range its calibration had later. The unit's
   * own firmware in the run is what shows the range applied to it.
   */
  private madeFor({ run }: DeviceCalibrationSummaryDto): ProvenFirmwareRangeDto | null {
    const isRangeProven = firmwareRangeHolds(run.versionRange, run.firmwareVersion) === true;
    return run.versionRange !== null && isRangeProven
      ? { ...run.versionRange, provenAt: run.createdAt }
      : null;
  }

  /** Read from the platform's own runs only: a bench tool may hand in a session months old. */
  private benchFirmware(
    history: DeviceCalibrationSummaryDto[],
  ): ActiveDeviceCalibrationDto["benchFirmware"] {
    const reports = history.flatMap(({ run }) =>
      run.inputSource === "bench_wizard" && run.firmwareVersion !== null
        ? [{ version: run.firmwareVersion, reportedAt: run.createdAt }]
        : [],
    );
    return reports.sort((a, b) => b.reportedAt.getTime() - a.reportedAt.getTime()).at(0) ?? null;
  }
}
