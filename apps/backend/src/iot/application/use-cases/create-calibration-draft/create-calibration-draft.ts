import { Injectable, Logger } from "@nestjs/common";

import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";

/**
 * Revises a released calibration as a new version rather than a copy, so its history stays in
 * one place. Runs keep using the latest release until the draft is released in turn.
 */
@Injectable()
export class CreateCalibrationDraftUseCase {
  private readonly logger = new Logger(CreateCalibrationDraftUseCase.name);

  constructor(private readonly definitionRepository: IotCalibrationDefinitionRepository) {}

  async execute(definitionId: string, userId: string): Promise<Result<CalibrationDefinitionDto>> {
    this.logger.log({
      msg: "Opening a calibration draft",
      operation: "createCalibrationDraft",
      definitionId,
      userId,
    });

    const draft = await this.definitionRepository.openDraft(definitionId);
    if (draft.isFailure()) {
      return failure(draft.error);
    }
    if (!draft.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    return success(draft.value);
  }
}
