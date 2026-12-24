import { Injectable } from "@nestjs/common";

import type { ListCalibrationDefinitionsQuery } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import type { FittedCalibrationDefinitionDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { CalibrationVersionResolver } from "../../services/calibration-version-resolver";

@Injectable()
export class ListCalibrationDefinitionsUseCase {
  constructor(
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly versionResolver: CalibrationVersionResolver,
  ) {}

  async execute(
    userId: string,
    { family, released, firmware, firmwareUnreported = false }: ListCalibrationDefinitionsQuery,
  ): Promise<Result<FittedCalibrationDefinitionDto[]>> {
    const definitions = await this.definitionRepository.listAccessible(userId, {
      family,
      released,
    });
    if (definitions.isFailure()) {
      return failure(definitions.error);
    }

    const isForAUnit = firmware !== undefined || firmwareUnreported;
    if (!isForAUnit) {
      return success(definitions.value);
    }

    const fits = await this.versionResolver.fits(definitions.value, firmware);
    if (fits.isFailure()) {
      return failure(fits.error);
    }

    return success(
      definitions.value.flatMap((definition) => {
        const fit = fits.value.get(definition.id);
        return fit === undefined ? [] : [{ ...definition, fit }];
      }),
    );
  }
}
