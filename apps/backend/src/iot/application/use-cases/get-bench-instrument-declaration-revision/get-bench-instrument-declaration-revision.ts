import { Injectable } from "@nestjs/common";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import type { BenchInstrumentDeclarationRevisionDto } from "../../../core/models/iot-bench-instrument-declaration.model";
import {
  DECLARATION_NOT_FOUND_MESSAGE,
  IotBenchInstrumentDeclarationRepository,
} from "../../../core/repositories/iot-bench-instrument-declaration.repository";

@Injectable()
export class GetBenchInstrumentDeclarationRevisionUseCase {
  constructor(
    private readonly declarationRepository: IotBenchInstrumentDeclarationRepository,
    private readonly authz: AuthorizationService,
  ) {}

  async execute(
    declarationId: string,
    revision: number,
    userId: string,
  ): Promise<Result<BenchInstrumentDeclarationRevisionDto>> {
    const found = await this.declarationRepository.findById(declarationId);
    if (found.isFailure()) {
      return failure(found.error);
    }

    const declaration = found.value;
    if (!declaration || !(await this.authz.isOrgMember(userId, declaration.organizationId))) {
      return failure(AppError.notFound(DECLARATION_NOT_FOUND_MESSAGE));
    }

    const result = await this.declarationRepository.findRevision(declarationId, revision);
    if (result.isFailure()) {
      return failure(result.error);
    }
    if (!result.value) {
      return failure(AppError.notFound("Bench instrument declaration revision not found"));
    }

    return success(result.value);
  }
}
