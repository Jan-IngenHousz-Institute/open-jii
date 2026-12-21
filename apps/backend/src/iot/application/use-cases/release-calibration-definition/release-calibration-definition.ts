import { Injectable, Logger } from "@nestjs/common";

import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionVersionDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";

/**
 * Freezes a draft into the version runs rely on. Its test runs stay as they are, and none is
 * needed first: a lab may release a calibration it has proven elsewhere.
 */
@Injectable()
export class ReleaseCalibrationDefinitionUseCase {
  private readonly logger = new Logger(ReleaseCalibrationDefinitionUseCase.name);

  constructor(private readonly definitionRepository: IotCalibrationDefinitionRepository) {}

  async execute(
    definitionId: string,
    userId: string,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
    this.logger.log({
      msg: "Releasing calibration definition",
      operation: "releaseCalibrationDefinition",
      definitionId,
      userId,
    });

    const released = await this.definitionRepository.release(definitionId, userId);
    if (released.isFailure()) {
      const isAlreadyReleased = released.error.code === "REPOSITORY_DUPLICATE";
      return failure(
        isAlreadyReleased
          ? AppError.conflict("This version of the calibration is already released")
          : released.error,
      );
    }
    if (!released.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    return success(released.value);
  }
}
