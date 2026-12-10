import { Injectable, Logger, Inject } from "@nestjs/common";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { failure, AppError, success } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { UserDto, CreateUserProfileDto, UpdateUserDto } from "../../../core/models/user.model";
import type { DatabricksPort } from "../../../core/ports/databricks.port";
import { DATABRICKS_PORT } from "../../../core/ports/databricks.port";
import { UserRepository } from "../../../core/repositories/user.repository";

@Injectable()
export class CreateUserProfileUseCase {
  private readonly logger = new Logger(CreateUserProfileUseCase.name);

  constructor(
    private readonly userRepository: UserRepository,
    @Inject(DATABRICKS_PORT) private readonly databricksPort: DatabricksPort,
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
  ) {}

  async execute(data: CreateUserProfileDto, userId: string) {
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

      const userProfileResult = await this.userRepository.transaction(async (tx) => {
        const profile = await this.userRepository.createOrUpdateUserProfile(tx, userId, data);
        await this.outboxRepository.owe(tx, [
          { recordType: "contributor", recordId: userId, experimentId: null },
        ]);
        return profile;
      });
      if (userProfileResult.isSuccess()) {
        this.outboxWorker.nudge();
      }

      return userProfileResult.chain(async (userProfile) => {
        // Update the user with the registered flag
        const updatedUser: UpdateUserDto = {
          registered: true,
        };
        const updatedResult = await this.userRepository.update(userId, updatedUser);
        if (updatedResult.isFailure()) {
          return failure(AppError.notFound(`Cannot update user with ID ${userId}`));
        }

        return success(userProfile);
      });
    });
  }
}
