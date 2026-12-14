import { Injectable, Logger } from "@nestjs/common";

import { AppError, Result, failure } from "../../../../common/utils/fp-utils";
import type { OrganizationProfileDto } from "../../../core/models/organization.model";
import { canViewOrganization, isOrganizationOwner } from "../../../core/organization-access";
import { OrganizationRepository } from "../../../core/repositories/organization.repository";
import { GetOrganizationUseCase } from "../get-organization/get-organization";

/** Removes the ROR link and leaves the fields it filled as they are. */
@Injectable()
export class UnlinkOrganizationRorUseCase {
  private readonly logger = new Logger(UnlinkOrganizationRorUseCase.name);

  constructor(
    private readonly organizationRepository: OrganizationRepository,
    private readonly getOrganizationUseCase: GetOrganizationUseCase,
  ) {}

  async execute(organizationId: string, userId: string): Promise<Result<OrganizationProfileDto>> {
    this.logger.log({
      msg: "Unlinking an organization from ROR",
      operation: "unlink-organization-ror",
      organizationId,
      userId,
    });

    const accessResult = await this.organizationRepository.findAccess(organizationId, userId);
    if (accessResult.isFailure()) {
      return failure(AppError.internal("Failed to load organization"));
    }
    const access = accessResult.value;
    if (!access || !canViewOrganization(access)) {
      return failure(AppError.notFound(`Organization with ID ${organizationId} not found`));
    }
    if (!isOrganizationOwner(access)) {
      return failure(AppError.forbidden("Only an owner can unlink the organization from ROR"));
    }

    const written = await this.organizationRepository.updateRorLink(organizationId, {
      rorId: null,
    });
    if (written.isFailure()) {
      return failure(AppError.internal("Failed to unlink the organization from ROR"));
    }

    return this.getOrganizationUseCase.execute(organizationId, userId);
  }
}
