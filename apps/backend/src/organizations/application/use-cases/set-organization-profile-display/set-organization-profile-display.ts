import { Injectable, Logger } from "@nestjs/common";

import { isPersonalOrgSlug } from "@repo/database";

import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { UserRepository } from "../../../../users/core/repositories/user.repository";
import type { OrganizationProfileDisplayDto } from "../../../core/models/organization.model";
import { OrganizationRepository } from "../../../core/repositories/organization.repository";

/**
 * Whether the caller's researcher profile lists one of their organizations. Only a public
 * organization can be switched on; switching off works for any of the caller's organizations
 * except the personal workspace. The choice is stored on the caller's own membership.
 */
@Injectable()
export class SetOrganizationProfileDisplayUseCase {
  private readonly logger = new Logger(SetOrganizationProfileDisplayUseCase.name);

  constructor(
    private readonly organizationRepository: OrganizationRepository,
    private readonly userRepository: UserRepository,
  ) {}

  async execute(
    organizationId: string,
    userId: string,
    showOnProfile: boolean,
  ): Promise<Result<OrganizationProfileDisplayDto>> {
    this.logger.log({
      msg: "Setting whether the caller's profile lists an organization",
      operation: "set-organization-profile-display",
      organizationId,
      userId,
    });

    const accessResult = await this.organizationRepository.findAccess(organizationId, userId);
    if (accessResult.isFailure()) {
      return accessResult;
    }

    const access = accessResult.value;
    if (!access?.memberRole) {
      return failure(AppError.notFound("You are not a member of this organization"));
    }
    if (isPersonalOrgSlug(access.slug)) {
      return failure(AppError.badRequest("Your personal workspace cannot be shown on a profile"));
    }

    const profileResult = await this.userRepository.findUserProfile(userId);
    if (profileResult.isFailure()) {
      return profileResult;
    }
    if (profileResult.value?.activated !== true) {
      return failure(
        AppError.forbidden("A deactivated profile cannot change which organizations it lists"),
      );
    }
    if (showOnProfile && access.visibility !== "public") {
      return failure(AppError.badRequest("Only a public organization can be shown on a profile"));
    }

    const setResult = await this.organizationRepository.setShowOnProfile(
      organizationId,
      userId,
      showOnProfile,
    );

    return setResult.chain((display) =>
      // Left between the read and the write.
      display
        ? success(display)
        : failure(AppError.notFound("You are not a member of this organization")),
    );
  }
}
