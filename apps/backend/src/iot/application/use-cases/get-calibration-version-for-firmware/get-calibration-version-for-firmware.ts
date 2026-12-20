import { Injectable } from "@nestjs/common";

import { Result, failure, AppError } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionVersionDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { CalibrationVersionResolver } from "../../services/calibration-version-resolver";

/** What Calibrate on a device runs on a unit: an open draft is never offered there. */
@Injectable()
export class GetCalibrationVersionForFirmwareUseCase {
  constructor(
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly versionResolver: CalibrationVersionResolver,
  ) {}

  async execute(
    definitionId: string,
    firmware: string | undefined,
  ): Promise<Result<CalibrationDefinitionVersionDto>> {
    const definition = await this.definitionRepository.findById(definitionId);
    if (definition.isFailure()) {
      return failure(definition.error);
    }
    if (!definition.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    return this.versionResolver.forFirmware(definition.value, firmware);
  }
}
