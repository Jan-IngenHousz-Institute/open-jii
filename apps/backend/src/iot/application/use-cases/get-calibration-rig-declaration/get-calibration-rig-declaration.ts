import { Injectable } from "@nestjs/common";

import { rigDeclarationRefs } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import type { CalibrationRigDeclarationDto } from "../../../core/models/iot-bench-instrument-declaration.model";
import {
  DECLARATION_NOT_FOUND_MESSAGE,
  IotBenchInstrumentDeclarationRepository,
} from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";

/**
 * A bench of another organization runs a calibration with the commands of the revision its rig
 * names, so whoever may read the calibration may read that revision. A released version keeps
 * the rig it was released with, so its revisions stay readable while a draft moves on. Read
 * access to the calibration is enforced upstream by @CanAccess; a revision no rig of the
 * calibration names stays refused.
 */
@Injectable()
export class GetCalibrationRigDeclarationUseCase {
  constructor(
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly declarationRepository: IotBenchInstrumentDeclarationRepository,
  ) {}

  async execute(
    definitionId: string,
    declarationId: string,
    revision: number,
  ): Promise<Result<CalibrationRigDeclarationDto>> {
    const definition = await this.definitionRepository.findById(definitionId);
    if (definition.isFailure()) {
      return failure(definition.error);
    }
    if (!definition.value) {
      return failure(AppError.notFound("Calibration definition not found"));
    }

    const isNamedByCurrentRig = rigDeclarationRefs(definition.value.captureProcedure).some(
      ({ declaration }) => declaration.id === declarationId && declaration.revision === revision,
    );
    if (!isNamedByCurrentRig) {
      const isNamedByReleasedRig = await this.definitionRepository.isNamedByReleasedRig(
        definitionId,
        { id: declarationId, revision },
      );
      if (isNamedByReleasedRig.isFailure()) {
        return failure(isNamedByReleasedRig.error);
      }
      if (!isNamedByReleasedRig.value) {
        return failure(AppError.notFound(DECLARATION_NOT_FOUND_MESSAGE));
      }
    }

    const found = await this.declarationRepository.findRigRevision(declarationId, revision);
    if (found.isFailure()) {
      return failure(found.error);
    }
    if (!found.value) {
      return failure(AppError.notFound(DECLARATION_NOT_FOUND_MESSAGE));
    }

    return success(found.value);
  }
}
