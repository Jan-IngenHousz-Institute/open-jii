import { Inject, Injectable, Logger } from "@nestjs/common";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { failureKind } from "../../../../common/utils/failure-kind";
import type { Result } from "../../../../common/utils/fp-utils";
import { NEWSLETTER_PORT } from "../../../../newsletter/core/ports/newsletter.port";
import type { NewsletterPort } from "../../../../newsletter/core/ports/newsletter.port";
import { NotificationDispatchService } from "../../../../notifications/application/services/notification-dispatch.service";
import { UserRepository } from "../../../core/repositories/user.repository";

export interface EmailChange {
  userId: string;
  previousEmail: string;
  newEmail: string;
}

/**
 * Carries what waits for an account's old address over to its new one and tells the old
 * address, only while the account holds the new one: of two changes confirmed together, the
 * one whose address lost carries nothing. Changing the address does not make a new account,
 * so each step runs whatever became of the one before it. The newsletter waits on a provider
 * that can be slow, so the request does not wait for it.
 */
@Injectable()
export class CarryEmailChangeUseCase {
  private readonly logger = new Logger(CarryEmailChangeUseCase.name);

  /**
   * Waits between tries of the move, at most about a second in all. Invitations left at the
   * released address would go to whoever signs in with it next, so a failure is retried.
   */
  moveRetryDelaysMs: readonly number[] = [100, 300, 600];

  constructor(
    private readonly userRepository: UserRepository,
    @Inject(NEWSLETTER_PORT) private readonly newsletter: NewsletterPort,
    private readonly notifications: NotificationDispatchService,
  ) {}

  async execute({ userId, previousEmail, newEmail }: EmailChange): Promise<void> {
    const held = await this.moveInvitations(userId, previousEmail, newEmail);
    if (held === false) {
      this.logger.warn({
        msg: "The account no longer holds the address it changed to, nothing was carried",
        operation: "carry-email-change",
        userId,
      });
      return;
    }

    await this.step("notify-previous-address", userId, () =>
      this.notifications.dispatch({
        type: "email_address_changed",
        recipientIds: [userId],
        actorId: null,
        params: { previousEmail, newEmail },
      }),
    );
    void this.step("move-newsletter-subscription", userId, () =>
      this.newsletter.moveSubscription(previousEmail, newEmail),
    );
  }

  /** Whether the account held the new address, or null when the move kept failing. */
  private async moveInvitations(
    userId: string,
    previousEmail: string,
    newEmail: string,
  ): Promise<boolean | null> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.moveRetryDelaysMs.length; attempt++) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.moveRetryDelaysMs[attempt - 1]));
      }
      try {
        const moved = await this.userRepository.moveInvitations(userId, previousEmail, newEmail);
        if (moved.isSuccess()) return moved.value.held;
        lastError = moved.error;
      } catch (error) {
        lastError = error;
      }
    }

    this.fail("move-invitations", userId, lastError);
    return null;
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
