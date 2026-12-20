import { Injectable } from "@nestjs/common";

import { Result, failure, success, AppError } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionVersionDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";

/** One released version, read-only: a version row never changes once released. */
@Injectable()
export class GetCalibrationDefinitionVersionUseCase {
  constructor(private readonly definitionRepository: IotCalibrationDefinitionRepository) {}

  async execute(
    definitionId: string,
    version: number,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
    const release = await this.definitionRepository.findRelease(definitionId, version);
    if (release.isFailure()) {
      return failure(release.error);
    }
    if (!release.value) {
      return failure(AppError.notFound(`Version ${version} of this calibration is not released`));
    }

    return success(release.value);
  }
}
