import { Injectable } from "@nestjs/common";

import { Result } from "../../../../common/utils/fp-utils";
import type { CalibrationReleaseDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";

/** The released versions only: a draft is the definition itself, read through its own route. */
@Injectable()
export class ListCalibrationDefinitionVersionsUseCase {
  constructor(private readonly definitionRepository: IotCalibrationDefinitionRepository) {}

  execute(definitionId: string): Promise<Result<CalibrationReleaseDto[]>> {
    return this.definitionRepository.listReleases(definitionId);
  }
}
