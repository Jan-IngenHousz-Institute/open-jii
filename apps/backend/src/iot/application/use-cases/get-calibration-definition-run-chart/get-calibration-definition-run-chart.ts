import { Injectable } from "@nestjs/common";

import { MAX_CHART_RUNS } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionRunPointDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";

/** The runs `ListCalibrationDefinitionRunsUseCase` pages, as far back as the chart draws them. */
@Injectable()
export class GetCalibrationDefinitionRunChartUseCase {
  constructor(private readonly runRepository: IotCalibrationRunRepository) {}

  execute(
    definitionId: string,
    userId: string,
    testRuns: boolean,
  ): Promise<Result<{ runs: CalibrationDefinitionRunPointDto[]; totalCount: number }>> {
    return this.runRepository.findChartByDefinition(
      { definitionId, userId, testRuns },
      MAX_CHART_RUNS,
    );
  }
}
