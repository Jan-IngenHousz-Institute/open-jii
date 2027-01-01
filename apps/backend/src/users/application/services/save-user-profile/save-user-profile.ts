import { Injectable } from "@nestjs/common";

import type { Result } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import type { CreateUserProfileDto, TrustedProfileWrite } from "../../../core/models/user.model";
import { UserRepository } from "../../../core/repositories/user.repository";

type SavedProfile = Pick<CreateUserProfileDto, "firstName" | "lastName" | "bio" | "activated">;

/** Writes a profile and owes the warehouse its contributor record in the same transaction. */
@Injectable()
export class SaveUserProfileService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
  ) {}

  async save(
    userId: string,
    data: CreateUserProfileDto,
    source?: TrustedProfileWrite | { termsVersion: string },
  ): Promise<Result<SavedProfile>> {
    const result = await this.userRepository.transaction(async (tx) => {
      // Take the account lock before writing the profile, in the same order as account deletion.
      const registering = source && "termsVersion" in source;
      if (registering) {
        await this.userRepository.register(tx, userId, source.termsVersion);
      }
      const profile = await this.userRepository.createOrUpdateUserProfile(
        tx,
        userId,
        data,
        registering ? undefined : source,
      );
      await this.outboxRepository.owe(tx, [
        { recordType: "contributor", recordId: userId, experimentId: null },
      ]);
      return profile;
    });
    if (result.isSuccess()) {
      this.outboxWorker.nudge();
    }
    return result;
  }
}
