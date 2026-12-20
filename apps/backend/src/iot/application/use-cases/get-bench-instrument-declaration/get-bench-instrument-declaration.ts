import { Injectable } from "@nestjs/common";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import type { BenchInstrumentDeclarationDetailDto } from "../../../core/models/iot-bench-instrument-declaration.model";
import {
  DECLARATION_NOT_FOUND_MESSAGE,
  IotBenchInstrumentDeclarationRepository,
} from "../../../core/repositories/iot-bench-instrument-declaration.repository";

@Injectable()
export class GetBenchInstrumentDeclarationUseCase {
  constructor(
    private readonly declarationRepository: IotBenchInstrumentDeclarationRepository,
    private readonly authz: AuthorizationService,
  ) {}

  async execute(
    declarationId: string,
    userId: string,
  ): Promise<Result<BenchInstrumentDeclarationDetailDto>> {
    const found = await this.declarationRepository.findById(declarationId);
    if (found.isFailure()) {
      return failure(found.error);
    }

    const declaration = found.value;
    if (!declaration || !(await this.authz.isOrgMember(userId, declaration.organizationId))) {
      return failure(AppError.notFound(DECLARATION_NOT_FOUND_MESSAGE));
    }

    const revisions = await this.declarationRepository.listRevisions(declarationId);
    if (revisions.isFailure()) {
      return failure(revisions.error);
    }

    return success({ ...declaration, revisions: revisions.value });
  }
}
