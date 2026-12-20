import { Injectable, Logger } from "@nestjs/common";

import { isFirmwareRangeOrdered } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { UpdateCalibrationDefinitionBody } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";

/**
 * Edits a draft in place. Its runs are test runs, which nothing relies on, so a draft stays
 * editable after any number of them. Once released, the version runs rely on is closed to
 * edits rather than quietly rewriting their history.
 */
@Injectable()
export class UpdateCalibrationDefinitionUseCase {
  private readonly logger = new Logger(UpdateCalibrationDefinitionUseCase.name);

  constructor(private readonly definitionRepository: IotCalibrationDefinitionRepository) {}

  async execute(
    definitionId: string,
    body: UpdateCalibrationDefinitionBody,
    userId: string,
  ): Promise<Result<CalibrationDefinitionDto>> {
    this.logger.log({
      msg: "Updating calibration definition",
      operation: "updateCalibrationDefinition",
      definitionId,
      userId,
    });

    const range = await this.checkFirmwareRange(definitionId, body);
    if (range.isFailure()) {
      return failure(range.error);
    }

    // The repository refuses the edit in the same statement that checks for a release, so
    // a release that lands while this request is in flight still freezes the definition.
    const updated = await this.definitionRepository.update(definitionId, body);
    if (updated.isFailure()) {
      return failure(updated.error);
    }
    if (updated.value) {
      return success(updated.value);
    }

    const existing = await this.definitionRepository.findById(definitionId);
    if (existing.isFailure()) {
      return failure(existing.error);
    }
    if (!existing.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }
    return failure(
      AppError.badRequest(
        "This calibration is released and cannot be edited; copy it into a new one instead",
      ),
    );
  }

  /** The contract checks the body's own range; an end the body leaves out keeps its stored value. */
  private async checkFirmwareRange(
    definitionId: string,
    body: UpdateCalibrationDefinitionBody,
  ): Promise<Result<void>> {
    const editsRange =
      body.minFirmwareVersion !== undefined || body.maxFirmwareVersion !== undefined;
    if (!editsRange) {
      return success(undefined);
    }

    const existing = await this.definitionRepository.findById(definitionId);
    if (existing.isFailure()) {
      return failure(existing.error);
    }
    if (!existing.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    const oldest =
      body.minFirmwareVersion === undefined
        ? existing.value.minFirmwareVersion
        : body.minFirmwareVersion;
    const newest =
      body.maxFirmwareVersion === undefined
        ? existing.value.maxFirmwareVersion
        : body.maxFirmwareVersion;
    if (isFirmwareRangeOrdered({ minFirmwareVersion: oldest, maxFirmwareVersion: newest })) {
      return success(undefined);
    }
    return failure(
      AppError.badRequest(
        `The newest firmware ${newest} must not be below the oldest ${oldest}`,
      ),
    );
  }
}
