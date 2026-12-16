import { Injectable, Logger } from "@nestjs/common";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { Result, success, failure, AppError } from "../../../../common/utils/fp-utils";
import {
  EMPTY_PROFILE_FIELDS,
  ProfileFieldsDto,
  UserProfileViewDto,
  UserProfileWithFieldsDto,
} from "../../../core/models/user.model";
import { UserRepository } from "../../../core/repositories/user.repository";

@Injectable()
export class GetUserProfileUseCase {
  private readonly logger = new Logger(GetUserProfileUseCase.name);

  constructor(private readonly userRepository: UserRepository) {}

  async execute(id: string, viewerId: string): Promise<Result<UserProfileViewDto>> {
    this.logger.log({
      msg: "Getting user profile",
      operation: "getUserProfile",
      userId: id,
    });

    const userProfileResult = await this.userRepository.findUserProfile(id);

    return userProfileResult.chain(async (userProfile: UserProfileWithFieldsDto | null) => {
      if (!userProfile) {
        this.logger.warn({
          msg: "User profile not found",
          errorCode: ErrorCodes.USER_PROFILE_NOT_FOUND,
          operation: "getUserProfile",
          userId: id,
        });
        return failure(AppError.notFound(`User profile with ID ${id} not found`));
      }

      // The route answers for any id, so only the owner of an active profile gets their iD
      // and profile fields.
      const isActiveOwner =
        viewerId.toLowerCase() === id.toLowerCase() && userProfile.activated === true;
      const orcidIdResult = isActiveOwner
        ? await this.userRepository.findOrcidId(id)
        : success(null);
      const fields: ProfileFieldsDto = isActiveOwner
        ? {
            position: userProfile.position,
            affiliation: userProfile.affiliation,
            affiliationRor: userProfile.affiliationRor,
            country: userProfile.country,
            links: userProfile.links,
            researchInterests: userProfile.researchInterests,
            orcidImportedAt: userProfile.orcidImportedAt,
          }
        : EMPTY_PROFILE_FIELDS;

      return orcidIdResult.chain((orcidId: string | null) => {
        this.logger.debug({
          msg: "User profile retrieved successfully",
          operation: "getUserProfile",
          userId: id,
          status: "success",
        });
        return success({ ...userProfile, ...fields, orcidId });
      });
    });
  }
}
