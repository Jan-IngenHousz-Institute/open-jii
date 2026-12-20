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

  /** The latest released version, by number, whose range holds the firmware; without one, the latest. */
  async forFirmware(
    definition: CalibrationDefinitionDto,
    firmware: string | undefined,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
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
    if (firmware === undefined) {
      return success(releases.value[0]);
    }

    const fitting = this.latestHolding(releases.value, firmware);
    if (!fitting) {
      return failure(
        this.outOfRange(
          `No released version of this calibration applies to firmware ${firmware}`,
          firmware,
          releases.value,
        ),
      );
    }
    return success(fitting);
  }

  /**
   * The version a run that names none relies on: the latest release whose range holds the
   * firmware, or the latest when none does or the unit reported none, so the run's own range
   * check refuses the unit in plain words. Only for a released calibration.
   */
  async forRun(
    definitionId: string,
    firmware: string | undefined,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
    const releases = await this.definitionRepository.listReleases(definitionId);
    if (releases.isFailure()) {
      return failure(releases.error);
    }

    const latest = releases.value[0];
    if (firmware === undefined) {
      return success(latest);
    }
    return success(this.latestHolding(releases.value, firmware) ?? latest);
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
    // Values need the firmware the unit reported; a unit that reported none gets the reason alone.
    return failure(
      firmware === undefined
        ? AppError.badRequest(issue)
        : this.outOfRange(issue, firmware, releases.value),
    );
  }

  private latestHolding(releases: CalibrationDefinitionVersionDto[], firmware: string) {
    return releases.find((release) => firmwareRangeIssue(release, firmware) === null);
  }

  private outOfRange(
    message: string,
    firmware: string,
    releases: CalibrationDefinitionVersionDto[],
  ): AppError {
    return AppError.reason(message, "FIRMWARE_OUT_OF_RANGE", {
      firmwareVersion: firmware,
      ranges: releases.map(({ version, minFirmwareVersion, maxFirmwareVersion }) => ({
        version,
        minFirmwareVersion,
        maxFirmwareVersion,
      })),
    });
  }
}
