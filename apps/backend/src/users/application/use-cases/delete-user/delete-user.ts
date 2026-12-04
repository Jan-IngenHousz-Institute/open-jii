import { Injectable, Logger, Inject } from "@nestjs/common";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { success, Result, failure, AppError } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { NewsletterQueueWorker } from "../../../../newsletter/application/services/newsletter-queue.worker";
import { NewsletterOperationRepository } from "../../../../newsletter/core/repositories/newsletter-operation.repository";
import { lockUserAccount } from "../../../../sharing/core/resource-staffing";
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
    private readonly outboxRepository: ExperimentDataOutboxRepository,
    private readonly outboxWorker: ExperimentDataOutboxWorker,
    private readonly newsletterOperations: NewsletterOperationRepository,
    private readonly newsletterQueue: NewsletterQueueWorker,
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

        // Soft delete
        this.logger.log({
          msg: "Soft-deleting user",
          operation: "deleteUser",
          userId: id,
        });
        const deleteResult = await this.userRepository.transaction(async (tx) => {
          // Read before the address is scrubbed, under the deletion's own lock on the account.
          await lockUserAccount(tx, id, "update");
          const address = await this.newsletterOperations.addressOf(tx, id);
          await this.userRepository.delete(tx, id);
          await this.outboxRepository.owe(tx, [
            { recordType: "contributor", recordId: id, experimentId: null },
          ]);
          // Last, so its locks on the addresses come after every other lock the deletion takes.
          return this.newsletterOperations.writeErasure(tx, id, address);
        });

        if (deleteResult.isFailure()) {
          return deleteResult;
        }

        this.outboxWorker.nudge();
        // The erasures are retried until Mailchimp confirms them; a failure stays as a row
        // with its address rather than as a log line nobody can act on.
        this.newsletterQueue.nudge();

        this.logger.log({
          msg: "User soft-deleted successfully",
          operation: "deleteUser",
          userId: id,
          status: "success",
        });

        return success(undefined);
      });
    });
  }
}
