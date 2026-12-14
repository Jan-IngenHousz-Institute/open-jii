import { Inject, Injectable, Logger } from "@nestjs/common";

import type {
  OrganizationRorFill,
  OrganizationRorFillField,
} from "@repo/api/domains/organization/organization.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure } from "../../../../common/utils/fp-utils";
import type { OrganizationProfileDto } from "../../../core/models/organization.model";
import { canViewOrganization, isOrganizationOwner } from "../../../core/organization-access";
import { ROR_PORT } from "../../../core/ports/ror.port";
import type { RorPort } from "../../../core/ports/ror.port";
import { OrganizationRepository } from "../../../core/repositories/organization.repository";
import { GetOrganizationUseCase } from "../get-organization/get-organization";

/**
 * Links an organization to a ROR record and copies the named fields from it. The values
 * come from the backend's own read of the record, never from the caller; `shown` only
 * refuses a write of values the owner did not see. Access answers as the reads do: 404 for
 * what the caller may not see, personal workspaces included.
 */
@Injectable()
export class LinkOrganizationRorUseCase {
  private readonly logger = new Logger(LinkOrganizationRorUseCase.name);

  constructor(
    private readonly organizationRepository: OrganizationRepository,
    private readonly getOrganizationUseCase: GetOrganizationUseCase,
    @Inject(ROR_PORT)
    private readonly rorPort: RorPort,
  ) {}

  async execute(
    organizationId: string,
    userId: string,
    rorId: string,
    fill: OrganizationRorFillField[],
    shown: OrganizationRorFill,
  ): Promise<Result<OrganizationProfileDto>> {
    this.logger.log({
      msg: "Linking an organization to a ROR record",
      operation: "link-organization-ror",
      organizationId,
      userId,
      rorId,
      fill,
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
      return failure(AppError.forbidden("Only an owner can link the organization to ROR"));
    }

    const record = await this.rorPort.getOrganization(rorId);
    if (record.isFailure()) {
      return record;
    }
    if (record.value.status !== "active") {
      return failure(
        AppError.badRequest(
          `ROR record ${rorId} is ${record.value.status}, not active`,
          ErrorCodes.ROR_RECORD_NOT_ACTIVE,
        ),
      );
    }

    const values = record.value.organization.fill;
    const changed = fill.filter((field) => values[field] !== shown[field]);
    if (changed.length > 0) {
      return failure(
        AppError.conflict(
          `ROR record ${rorId} has changed: ${changed.join(", ")}`,
          ErrorCodes.ROR_RECORD_CHANGED,
        ),
      );
    }

    const written = await this.organizationRepository.updateRorLink(organizationId, {
      rorId,
      ...(fill.includes("type") && values.type !== null ? { type: values.type } : {}),
      ...(fill.includes("location") && values.location !== null
        ? { location: values.location }
        : {}),
      ...(fill.includes("website") && values.website !== null ? { website: values.website } : {}),
    });
    if (written.isFailure()) {
      return failure(AppError.internal("Failed to link the organization to ROR"));
    }

    return this.getOrganizationUseCase.execute(organizationId, userId);
  }
}
