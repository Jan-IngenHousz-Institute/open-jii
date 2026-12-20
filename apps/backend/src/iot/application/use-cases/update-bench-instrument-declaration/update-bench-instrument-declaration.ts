import { Injectable, Logger } from "@nestjs/common";

import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AppError, Result, failure } from "../../../../common/utils/fp-utils";
import type { BenchInstrumentDeclarationDto } from "../../../core/models/iot-bench-instrument-declaration.model";
import {
  DECLARATION_NOT_FOUND_MESSAGE,
  IotBenchInstrumentDeclarationRepository,
} from "../../../core/repositories/iot-bench-instrument-declaration.repository";

/** Any member of the owning organization may change it; each change is a new revision. */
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

    const declaration = found.value;
    if (!declaration || !(await this.authz.isOrgMember(userId, declaration.organizationId))) {
      return failure(AppError.notFound(DECLARATION_NOT_FOUND_MESSAGE));
    }

    return this.declarationRepository.addRevision(declarationId, content, userId);
  }
}
