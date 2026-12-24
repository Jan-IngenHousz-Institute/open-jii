import { Injectable, Logger } from "@nestjs/common";

import { rigDeclarationRefs } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CreateCalibrationDefinitionBody } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import type { CalibrationDefinitionDto } from "../../../core/models/iot-calibration.model";
import {
  IotBenchInstrumentDeclarationRepository,
  RIG_DECLARATION_OUTSIDE_ORGANIZATION_MESSAGE,
} from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";

@Injectable()
export class CreateCalibrationDefinitionUseCase {
  private readonly logger = new Logger(CreateCalibrationDefinitionUseCase.name);

  constructor(
    private readonly definitionRepository: IotCalibrationDefinitionRepository,
    private readonly declarationRepository: IotBenchInstrumentDeclarationRepository,
    private readonly authz: AuthorizationService,
  ) {}

  async execute(
    body: CreateCalibrationDefinitionBody,
    userId: string,
  ): Promise<Result<CalibrationDefinitionDto>> {
    this.logger.log({
      msg: "Creating calibration definition",
      operation: "createCalibrationDefinition",
      name: body.name,
      family: body.family,
      userId,
    });

    const outside = await this.declarationRepository.rolesOutsideOrganization(
      rigDeclarationRefs(body.captureProcedure),
      body.organizationId ?? null,
      userId,
    );
    if (outside.isFailure()) {
      return failure(outside.error);
    }
    if (outside.value.length > 0) {
      return failure(
        AppError.badRequest(
          `${RIG_DECLARATION_OUTSIDE_ORGANIZATION_MESSAGE}: ${outside.value.join(", ")}`,
        ),
      );
    }

    const result = await this.definitionRepository.create(
      {
        family: body.family,
        name: body.name,
        description: body.description ?? null,
        captureProcedure: body.captureProcedure,
        script: body.script,
        outputSchema: body.outputSchema,
        // Dropping this silently would leave the firmware gate on every definition the
        // API creates permanently open, and older firmware answers unknown commands with
        // numbers that look like readings.
        minFirmwareVersion: body.minFirmwareVersion ?? null,
        maxFirmwareVersion: body.maxFirmwareVersion ?? null,
        // Rows inserted outside this use case keep the column default, public.
        visibility: body.visibility ?? "private",
      },
      userId,
      body.organizationId ?? null,
    );
    if (result.isFailure()) {
      return failure(result.error);
    }

    return success(result.value[0]);
  }
}
