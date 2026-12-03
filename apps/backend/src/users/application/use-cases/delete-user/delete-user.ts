import { Injectable, Logger, Inject } from "@nestjs/common";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { success, Result, failure, AppError } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import type { NewsletterPort } from "../../../../newsletter/core/ports/newsletter.port";
import {
  NEWSLETTER_PORT,
  SUBSCRIPTION_MOVE_MAX_SECONDS,
} from "../../../../newsletter/core/ports/newsletter.port";
import { UserDto } from "../../../core/models/user.model";
import type { DatabricksPort } from "../../../core/ports/databricks.port";
import { DATABRICKS_PORT } from "../../../core/ports/databricks.port";
import {
  SOLE_ORGANIZATION_OWNER_MESSAGE,
  SOLE_RESOURCE_ADMIN_MESSAGE,
  UserRepository,
} from "../../../core/repositories/user.repository";

@Injectable()
export class DeleteUserUseCase {
  private readonly logger = new Logger(DeleteUserUseCase.name);

  constructor(
    private readonly userRepository: UserRepository,
    @Inject(DATABRICKS_PORT) private readonly databricksPort: DatabricksPort,
    @Inject(NEWSLETTER_PORT) private readonly newsletterPort: NewsletterPort,
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
  ) {}

  async execute(id: string): Promise<Result<void>> {
    this.logger.log({
      msg: "Starting user deletion",
      operation: "deleteUser",
      userId: id,
    });

    // Check if user exists
    const userResult = await this.userRepository.findOne(id);

    return userResult.chain(async (user: UserDto | null) => {
      if (!user) {
        this.logger.warn({
          msg: "Attempt to delete non-existent user",
          errorCode: ErrorCodes.USER_NOT_FOUND,
          operation: "deleteUser",
          userId: id,
        });
        return failure(AppError.notFound(`User with ID ${id} not found`));
      }

      // Pre-flight blockers: surface the hand-off UX before anything is touched.
      // `UserRepository.delete` re-checks both inside its transaction under row
      // locks, which is what actually makes the invariants hold.
      const organizationCheckResult = await this.userRepository.findSoleOwnedOrganizations(id);
      if (organizationCheckResult.isFailure()) {
        return organizationCheckResult;
      }
      if (organizationCheckResult.value.length > 0) {
        this.logger.warn({
          msg: "Cannot delete user - sole owner of shared organizations",
          errorCode: ErrorCodes.USER_IS_ONLY_ORG_OWNER,
          operation: "deleteUser",
          userId: id,
          organizationIds: organizationCheckResult.value.map((org) => org.id),
        });
        return failure(AppError.forbidden(SOLE_ORGANIZATION_OWNER_MESSAGE));
      }

      const adminCheckResult = await this.userRepository.isOnlyAdminOfAnyResources(id);

      return adminCheckResult.chain(async (isOnlyAdmin: boolean) => {
        if (isOnlyAdmin) {
          this.logger.warn({
            msg: "Cannot delete user - only admin of shared resources",
            errorCode: ErrorCodes.USER_IS_ONLY_ADMIN,
            operation: "deleteUser",
            userId: id,
          });
          return failure(AppError.forbidden(SOLE_RESOURCE_ADMIN_MESSAGE));
        }

        // Read before the deletion, which removes the notice it comes from.
        const previousEmail = await this.userRepository.findRecentPreviousEmail(
          id,
          SUBSCRIPTION_MOVE_MAX_SECONDS,
        );
        if (previousEmail.isFailure()) {
          return previousEmail;
        }

        // Soft delete
        this.logger.log({
          msg: "Soft-deleting user",
          operation: "deleteUser",
          userId: id,
        });
        const deleteResult = await this.userRepository.transaction(async (tx) => {
          await this.userRepository.delete(tx, id);
          await this.outboxRepository.owe(tx, [
            { recordType: "contributor", recordId: id, experimentId: null },
          ]);
        });

        if (deleteResult.isFailure()) {
          return deleteResult;
        }

        this.outboxWorker.nudge();

        this.logger.log({
          msg: "User soft-deleted successfully",
          operation: "deleteUser",
          userId: id,
          status: "success",
        });

        // Erase the newsletter member only after the local transaction has completed. This is
        // deliberately best-effort: a provider outage must not leave the account half-deleted or
        // prevent the local GDPR deletion from completing. A recent email change may still be
        // moving the member from the previous address to this one, so the previous address goes
        // first: gone before the move's rename, the member cannot reappear at the current one.
        for (const email of [previousEmail.value, user.email]) {
          if (email !== null) await this.eraseNewsletterMember(id, email);
        }

        this.logger.log({
          msg: "User deletion completed",
          operation: "deleteUser",
          userId: id,
          status: "success",
        });

        return success(undefined);
      });
    });
  }

  private async eraseNewsletterMember(userId: string, email: string): Promise<void> {
    try {
      const newsletterDeleteResult = await this.newsletterPort.deleteMember(email);

      if (newsletterDeleteResult.isFailure()) {
        this.logger.error({
          msg: "Account deleted, but newsletter member erasure is incomplete",
          errorCode: newsletterDeleteResult.error.code,
          operation: "deleteUserNewsletterErasure",
          userId,
          error: newsletterDeleteResult.error.message,
          gdprErasureComplete: false,
          requiresManualIntervention: true,
        });
      }
    } catch (error) {
      this.logger.error({
        msg: "Account deleted, but newsletter member erasure threw unexpectedly",
        errorCode: ErrorCodes.MAILCHIMP_DELETE_FAILED,
        operation: "deleteUserNewsletterErasure",
        userId,
        error: error instanceof Error ? error.message : String(error),
        gdprErasureComplete: false,
        requiresManualIntervention: true,
      });
    }
  }
}
