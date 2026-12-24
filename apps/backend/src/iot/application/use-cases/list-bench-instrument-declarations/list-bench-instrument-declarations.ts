import { Injectable } from "@nestjs/common";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AppError, Result, failure } from "../../../../common/utils/fp-utils";
import type { BenchInstrumentDeclarationDto } from "../../../core/models/iot-bench-instrument-declaration.model";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";

@Injectable()
export class ListBenchInstrumentDeclarationsUseCase {
  constructor(
    private readonly declarationRepository: IotBenchInstrumentDeclarationRepository,
    private readonly authz: AuthorizationService,
  ) {}

  async execute(
    organizationId: string,
    userId: string,
  ): Promise<Result<BenchInstrumentDeclarationDto[]>> {
    if (!(await this.authz.isOrgMember(userId, organizationId))) {
      return failure(AppError.forbidden("You are not a member of this organization"));
    }

    return this.declarationRepository.listByOrganization(organizationId);
  }
}
