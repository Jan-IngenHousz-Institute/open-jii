import { Injectable } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import { firmwareRangeIssue } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result, failure, success, AppError } from "../../../common/utils/fp-utils";
import type {
  CalibrationDefinitionDto,
  CalibrationDefinitionVersionDto,
} from "../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../core/repositories/iot-calibration-definition.repository";

/**
 * Picks the released version a unit runs. Nothing pins a version, so a unit always runs the
 * latest released version whose firmware range holds what it reported, and a refusal names
 * every released range so the operator can see which firmware would fit.
 */
@Injectable()
export class CalibrationVersionResolver {
  constructor(private readonly definitionRepository: IotCalibrationDefinitionRepository) {}

  /** The latest released version, by number: the rig to show before the unit has said anything. */
  async latest(
    definition: CalibrationDefinitionDto,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
    const releases = await this.releasesOf(definition);
    if (releases.isFailure()) {
      return failure(releases.error);
    }
    return success(releases.value[0]);
  }

  /**
   * The latest released version, by number, whose range holds what the unit reported. A unit
   * that reported no firmware fits only a version open at both ends.
   */
  async forFirmware(
    definition: CalibrationDefinitionDto,
    firmware: string | undefined,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
    const releases = await this.releasesOf(definition);
    if (releases.isFailure()) {
      return failure(releases.error);
    }

    const fitting = releases.value.find(
      (release) => firmwareRangeIssue(release, firmware) === null,
    );
    if (!fitting) {
      return failure(
        this.outOfRange(
          firmware === undefined
            ? "No released version of this calibration applies to a device that reports no firmware"
            : `No released version of this calibration applies to firmware ${firmware}`,
          firmware,
          releases.value,
        ),
      );
    }
    return success(fitting);
  }

  /** The released version a run names by number, refused when its range does not hold the firmware. */
  async byNumber(
    definitionId: string,
    version: number,
    firmware: string | undefined,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
    const releases = await this.definitionRepository.listReleases(definitionId);
    if (releases.isFailure()) {
      return failure(releases.error);
    }

    const release = releases.value.find((candidate) => candidate.version === version);
    if (!release) {
      return failure(AppError.badRequest(`Version ${version} of this calibration is not released`));
    }

    const issue = firmwareRangeIssue(release, firmware);
    if (issue === null) {
      return success(release);
    }
    return failure(this.outOfRange(issue, firmware, releases.value));
  }

  private async releasesOf(
    definition: CalibrationDefinitionDto,
  ): Promise<Result<CalibrationDefinitionVersionDto[]>> {
    const releases = await this.definitionRepository.listReleases(definition.id);
    if (releases.isFailure()) {
      return failure(releases.error);
    }
    if (releases.value.length === 0) {
      return failure(
        AppError.reason(
          "This calibration has no released version",
          "CALIBRATION_NOT_RELEASED",
          { definitionName: definition.name },
          StatusCodes.NOT_FOUND,
        ),
      );
    }
    return success(releases.value);
  }

  private outOfRange(
    message: string,
    firmware: string | undefined,
    releases: CalibrationDefinitionVersionDto[],
  ): AppError {
    const ranges = releases.map(({ version, minFirmwareVersion, maxFirmwareVersion }) => ({
      version,
      minFirmwareVersion,
      maxFirmwareVersion,
    }));

    return firmware === undefined
      ? AppError.reason(message, "FIRMWARE_NOT_REPORTED", { ranges })
      : AppError.reason(message, "FIRMWARE_OUT_OF_RANGE", { firmwareVersion: firmware, ranges });
  }
}
