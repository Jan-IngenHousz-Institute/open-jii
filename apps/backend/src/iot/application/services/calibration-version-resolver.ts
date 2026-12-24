import { Injectable } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import { captureWritesDeviceName } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { firmwareRangeIssue } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationFit } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result, failure, success, AppError } from "../../../common/utils/fp-utils";
import type {
  CalibrationDefinitionDto,
  CalibrationDefinitionVersionDto,
  CalibrationReleaseDto,
} from "../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../core/repositories/iot-calibration-definition.repository";

type NamedDefinition = Pick<CalibrationDefinitionDto, "id" | "name">;

/**
 * Picks the released version a unit runs. Nothing pins a version, so a unit always runs the
 * latest released version whose firmware range holds what it reported, and a refusal names
 * every released range so the operator can see which firmware would fit.
 */
@Injectable()
export class CalibrationVersionResolver {
  constructor(private readonly definitionRepository: IotCalibrationDefinitionRepository) {}

  /** The latest released version, by number: the rig to show before the unit has said anything. */
  async latest(definition: NamedDefinition): Promise<Result<CalibrationDefinitionVersionDto>> {
    const latest = await this.definitionRepository.findLatestReleasedVersion(definition.id);
    if (latest.isFailure()) {
      return failure(latest.error);
    }
    if (latest.value === null) {
      return failure(this.notReleased(definition));
    }
    return this.inFull(definition.id, latest.value);
  }

  /**
   * The latest released version, by number, whose range holds what the unit reported. A unit
   * that reported no firmware fits only a version open at both ends.
   */
  async forFirmware(
    definition: NamedDefinition,
    firmware: string | undefined,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
    const releases = await this.definitionRepository.listReleases(definition.id);
    if (releases.isFailure()) {
      return failure(releases.error);
    }

    const fitting = this.fitting(definition, releases.value, firmware);
    if (fitting.isFailure()) {
      return failure(fitting.error);
    }
    return this.inFull(definition.id, fitting.value.version);
  }

  /**
   * What `forFirmware` picks for each definition, with the rig a client needs to tell whether it
   * can run it, or the refusal. One deleted between the reads is not in the map.
   */
  async fits(
    definitions: NamedDefinition[],
    firmware: string | undefined,
  ): Promise<Result<Map<string, CalibrationFit>>> {
    const releases = await this.definitionRepository.listReleasesOf(
      definitions.map(({ id }) => id),
    );
    if (releases.isFailure()) {
      return failure(releases.error);
    }

    const fits = new Map<string, CalibrationFit>();
    const chosen: CalibrationReleaseDto[] = [];
    for (const definition of definitions) {
      const fitting = this.fitting(definition, releases.value.get(definition.id) ?? [], firmware);
      if (fitting.isSuccess()) {
        chosen.push(fitting.value);
        continue;
      }

      const reason = AppError.reasonRefusal(fitting.error);
      if (reason === null) {
        return failure(fitting.error);
      }
      fits.set(definition.id, { fits: false, reason });
    }

    const procedures = await this.definitionRepository.findCaptureProcedures(
      chosen.map(({ id }) => id),
    );
    if (procedures.isFailure()) {
      return failure(procedures.error);
    }

    for (const { id, definitionId, version } of chosen) {
      const procedure = procedures.value.get(id);
      if (procedure !== undefined) {
        fits.set(definitionId, {
          fits: true,
          version,
          instruments: procedure.instruments,
          writesDeviceName: captureWritesDeviceName(procedure),
        });
      }
    }
    return success(fits);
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
      return this.inFull(definitionId, version);
    }
    return failure(this.outOfRange(issue, firmware, releases.value));
  }

  /** The rule itself, over releases listed from the highest number down. */
  private fitting(
    definition: NamedDefinition,
    releases: CalibrationReleaseDto[],
    firmware: string | undefined,
  ): Result<CalibrationReleaseDto> {
    if (releases.length === 0) {
      return failure(this.notReleased(definition));
    }

    const fitting = releases.find((release) => firmwareRangeIssue(release, firmware) === null);
    if (!fitting) {
      return failure(
        this.outOfRange(
          firmware === undefined
            ? "No released version of this calibration applies to a device that reports no firmware"
            : `No released version of this calibration applies to firmware ${firmware}`,
          firmware,
          releases,
        ),
      );
    }
    return success(fitting);
  }

  /** The one version that is used, read whole. It goes only with its calibration. */
  private async inFull(
    definitionId: string,
    version: number,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
    const release = await this.definitionRepository.findRelease(definitionId, version);
    if (release.isFailure()) {
      return failure(release.error);
    }
    if (!release.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }
    return success(release.value);
  }

  private notReleased(definition: NamedDefinition): AppError {
    return AppError.reason(
      "This calibration has no released version",
      "CALIBRATION_NOT_RELEASED",
      { definitionName: definition.name },
      StatusCodes.NOT_FOUND,
    );
  }

  private outOfRange(
    message: string,
    firmware: string | undefined,
    releases: CalibrationReleaseDto[],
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
