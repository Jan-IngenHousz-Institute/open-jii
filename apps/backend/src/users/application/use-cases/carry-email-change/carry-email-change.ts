import { Inject, Injectable, Logger } from "@nestjs/common";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { NEWSLETTER_PORT } from "../../../../newsletter/core/ports/newsletter.port";
import type { NewsletterPort } from "../../../../newsletter/core/ports/newsletter.port";
import { NotificationDispatchService } from "../../../../notifications/application/services/notification-dispatch.service";
import { UserRepository } from "../../../core/repositories/user.repository";
import { AcceptPendingInvitationsUseCase } from "../accept-pending-invitations/accept-pending-invitations";

export interface EmailChange {
  userId: string;
  previousEmail: string;
  newEmail: string;
}

/**
 * Carries what waits for an account's old address over to its new one and tells the old
 * address. Changing the address does not make a new account, so each step runs whatever
 * became of the one before it. The notice goes before the newsletter, which waits on a
 * provider that can be slow.
 */
@Injectable()
export class CarryEmailChangeUseCase {
  private readonly logger = new Logger(CarryEmailChangeUseCase.name);

  constructor(
    private readonly userRepository: UserRepository,
    private readonly acceptPendingInvitations: AcceptPendingInvitationsUseCase,
    @Inject(NEWSLETTER_PORT) private readonly newsletter: NewsletterPort,
    private readonly notifications: NotificationDispatchService,
  ) {}

  async execute({ userId, previousEmail, newEmail }: EmailChange): Promise<void> {
    await this.step("move-organization-invitations", userId, () =>
      this.userRepository.moveOrganizationInvitations(previousEmail, newEmail),
    );
    await this.step("accept-experiment-invitations", userId, () =>
      this.acceptPendingInvitations.execute(userId, previousEmail),
    );
    await this.step("notify-previous-address", userId, () =>
      this.notifications.dispatch({
        type: "email_address_changed",
        recipientIds: [userId],
        actorId: null,
        params: { previousEmail, newEmail },
      }),
    );
    await this.step("move-newsletter-subscription", userId, () =>
      this.newsletter.moveSubscription(previousEmail, newEmail),
    );
  }

  private async step(name: string, userId: string, run: () => Promise<Result<unknown>>) {
    try {
      const result = await run();
      if (result.isFailure()) {
        this.fail(name, userId, result.error);
      }
    } catch (error) {
      this.fail(name, userId, error);
    }
  }

  private fail(step: string, userId: string, error: unknown) {
    this.logger.error({
      msg: "A step after an email change failed, the change stands",
      errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
      operation: "carry-email-change",
      step,
      userId,
      failure: failureKind(error),
    });
  }
}

// A failed query's message quotes its parameters, here both addresses, so only the kind
// of failure is logged.
function failureKind(error: unknown): string {
  if (error instanceof AppError) return error.code;
  if (error instanceof Error) {
    return "code" in error && typeof error.code === "string" ? error.code : error.name;
  }
  return "unknown";
}
