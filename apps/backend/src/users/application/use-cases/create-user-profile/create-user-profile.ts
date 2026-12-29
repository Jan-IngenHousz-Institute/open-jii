import { Injectable, Logger } from "@nestjs/common";

import type { CreateUserProfileBody } from "@repo/api/domains/user/user.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { failure, AppError } from "../../../../common/utils/fp-utils";
import type { UserDto } from "../../../core/models/user.model";
import { UserRepository } from "../../../core/repositories/user.repository";
import { SaveUserProfileService } from "../../services/save-user-profile/save-user-profile";

@Injectable()
export class CreateUserProfileUseCase {
  private readonly logger = new Logger(CreateUserProfileUseCase.name);

  constructor(
    private readonly userRepository: UserRepository,
    private readonly saveUserProfile: SaveUserProfileService,
  ) {}

  async execute({ acceptedTerms, ...data }: CreateUserProfileBody, userId: string) {
    this.logger.log({
      msg: "Creating user profile",
      operation: "createUserProfile",
      userId,
    });

    // Check if user exists
    const userResult = await this.userRepository.findOne(userId);

    return userResult.chain(async (user: UserDto | null) => {
      if (!user) {
        this.logger.warn({
          msg: "Attempt to create profile for non-existent user",
          errorCode: ErrorCodes.USER_NOT_FOUND,
          operation: "createUserProfile",
          userId,
        });
        return failure(AppError.notFound(`User with ID ${userId} not found`));
      }

      // Get existing profile to compare changes
      const existingProfileResult = await this.userRepository.findUserProfile(userId);
      if (existingProfileResult.isFailure()) {
        return existingProfileResult;
      }
      // Unknown keys are stripped by the contract, so a body can arrive with nothing to change;
      // the lists an edit started from change nothing on their own.
      const changes = Object.keys(data).filter(
        (key) => key !== "expectedResearchInterests" && key !== "expectedLinks",
      );
      if (existingProfileResult.value && changes.length === 0) {
        return failure(AppError.badRequest("There is nothing to save in this request"));
      }

      const registering = !user.registered || !existingProfileResult.value;
      if (registering && acceptedTerms !== true) {
        return failure(AppError.badRequest("Accept the terms and conditions to register"));
      }

      return this.saveUserProfile.save(userId, data, registering ? "registration" : undefined);
    });
  }
}
