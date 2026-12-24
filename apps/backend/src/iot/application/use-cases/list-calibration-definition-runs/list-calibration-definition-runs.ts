import { Injectable } from "@nestjs/common";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionRunDto } from "../../../core/models/iot-calibration.model";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { RunDeclaredInstruments } from "../../services/run-declared-instruments";

/**
 * A calibration's runs on the devices the caller's Devices page lists. That list has no
 * experiment arm, so a device the caller reads only through an experiment binding is left out,
 * and a run follows its device to whichever organization owns it now.
 */
@Injectable()
export class ListCalibrationDefinitionRunsUseCase {
  constructor(
    private readonly runRepository: IotCalibrationRunRepository,
    private readonly declaredInstruments: RunDeclaredInstruments,
  ) {}

  async execute(
    definitionId: string,
    userId: string,
    { testRuns, page, pageSize }: { testRuns: boolean; page: number; pageSize: number },
  ): Promise<
    Result<{ items: CalibrationDefinitionRunDto[]; totalCount: number; testRunCount: number }>
  > {
    const runs = await this.runRepository.findPageByDefinition(
      { definitionId, userId, testRuns },
      page,
      pageSize,
    );
    if (runs.isFailure()) {
      return failure(runs.error);
    }

    const { items, ...counts } = runs.value;
    const described = await this.declaredInstruments.describe(items);
    if (described.isFailure()) {
      return failure(described.error);
    }

    return success({ items: described.value, ...counts });
  }
}
