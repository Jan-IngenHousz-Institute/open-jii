import { Injectable, Logger } from "@nestjs/common";

import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AppError, Result, failure } from "../../../../common/utils/fp-utils";
import type { BenchInstrumentDeclarationDto } from "../../../core/models/iot-bench-instrument-declaration.model";
import {
  DECLARATION_NOT_FOUND_MESSAGE,
  IotBenchInstrumentDeclarationRepository,
} from "../../../core/repositories/iot-bench-instrument-declaration.repository";

@Injectable()
export class UpdateBenchInstrumentDeclarationUseCase {
  private readonly logger = new Logger(UpdateBenchInstrumentDeclarationUseCase.name);

  constructor(
    private readonly declarationRepository: IotBenchInstrumentDeclarationRepository,
    private readonly authz: AuthorizationService,
  ) {}

  async execute(
    declarationId: string,
    content: BenchInstrumentDeclarationContent,
    userId: string,
  ): Promise<Result<BenchInstrumentDeclarationDto>> {
    this.logger.log({
      msg: "Revising a bench instrument declaration",
      operation: "updateBenchInstrumentDeclaration",
      declarationId,
      userId,
    });

    const found = await this.declarationRepository.findById(declarationId);
    if (found.isFailure()) {
      return failure(found.error);
    }

    if (!found.value) {
      return failure(AppError.notFound(DECLARATION_NOT_FOUND_MESSAGE));
    }

    // The declaration is the instrument's safety envelope, so changing it takes the bar
    // editing a calibration does: owner or admin of the organization.
    const decision = await this.authz.canByOrgRole(
      userId,
      found.value.organizationId,
      "calibration_definition",
      "manage",
    );
    if (!decision.allow) {
      return failure(
        decision.reason === "not-found"
          ? AppError.notFound(DECLARATION_NOT_FOUND_MESSAGE)
          : AppError.forbidden("You cannot change this bench instrument declaration"),
      );
    }

    return this.declarationRepository.addRevision(declarationId, content, userId);
  }
}
