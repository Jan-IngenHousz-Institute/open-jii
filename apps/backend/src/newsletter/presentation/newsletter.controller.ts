import { Controller, Inject, Logger } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { newsletterContract } from "@repo/api/domains/newsletter/newsletter.contract";

import { AppError } from "../../common/utils/fp-utils";
import type { Result } from "../../common/utils/fp-utils";
import { throwOrpcError, throwOrpcFailure } from "../../common/utils/orpc-fp";
import { UserRepository } from "../../users/core/repositories/user.repository";
import { NEWSLETTER_PORT, SUBSCRIPTION_MOVE_MAX_SECONDS } from "../core/ports/newsletter.port";
import type { NewsletterPort } from "../core/ports/newsletter.port";

/**
 * Authenticated newsletter endpoints. All operate on the signed-in account's own
 * email only; Mailchimp is the source of truth for the reported status.
 */
@Controller()
export class NewsletterController {
  private readonly logger = new Logger(NewsletterController.name);

  constructor(
    @Inject(NEWSLETTER_PORT) private readonly newsletter: NewsletterPort,
    private readonly userRepository: UserRepository,
  ) {}

  @Implement(newsletterContract.getStatus)
  getStatus(@Session() session: UserSession) {
    return implement(newsletterContract.getStatus).handler(async () => {
      const email = await this.requireEmail(session);
      const result = await this.newsletter.getStatus(email);
      if (result.isSuccess()) {
        return { status: result.value };
      }
      return throwOrpcFailure(result, this.logger, "getStatus");
    });
  }

  @Implement(newsletterContract.subscribeDirect)
  subscribeDirect(@Session() session: UserSession) {
    return implement(newsletterContract.subscribeDirect).handler(async () => {
      const email = await this.requireEmail(session);
      const previousEmail = await this.userRepository.findRecentPreviousEmail(
        session.user.id,
        SUBSCRIPTION_MOVE_MAX_SECONDS,
      );
      if (previousEmail.isFailure()) {
        return throwOrpcFailure(previousEmail, this.logger, "subscribeDirect");
      }

      // A recent email change may still be moving the member from the previous address to this
      // one. Unlike unsubscribing and deleting, this address goes first: with its member in place
      // the move's rename can only fail or find it moved already, and the previous address is
      // then unsubscribed, even after a failed subscribe, so nothing there keeps getting mail.
      const result = await this.newsletter.subscribeDirect(email);
      const left =
        previousEmail.value === null
          ? null
          : await this.newsletter.unsubscribe(previousEmail.value);
      if (left?.isFailure()) {
        return throwOrpcFailure(left, this.logger, "subscribeDirect");
      }
      if (result.isSuccess()) {
        this.logger.log({
          msg: "Newsletter direct subscribe",
          operation: "subscribeDirect",
          status: result.value,
        });
        return { status: result.value };
      }
      return throwOrpcFailure(result, this.logger, "subscribeDirect");
    });
  }

  @Implement(newsletterContract.unsubscribe)
  unsubscribe(@Session() session: UserSession) {
    return implement(newsletterContract.unsubscribe).handler(async () => {
      const email = await this.requireEmail(session);
      const previousEmail = await this.userRepository.findRecentPreviousEmail(
        session.user.id,
        SUBSCRIPTION_MOVE_MAX_SECONDS,
      );
      if (previousEmail.isFailure()) {
        return throwOrpcFailure(previousEmail, this.logger, "unsubscribe");
      }

      // A recent email change may still be moving the member from the previous address to this
      // one. Unsubscribed there first, the member arrives here unsubscribed or not at all.
      const results: Result<void>[] = [];
      for (const address of [previousEmail.value, email]) {
        if (address !== null) results.push(await this.newsletter.unsubscribe(address));
      }
      const failed = results.find((result) => result.isFailure());
      if (failed) {
        return throwOrpcFailure(failed, this.logger, "unsubscribe");
      }
      return { status: "unsubscribed" as const };
    });
  }

  // Read from the account, because another device's session can hold an address it has
  // since changed for up to a day.
  private async requireEmail(session: UserSession): Promise<string> {
    const user = await this.userRepository.findOne(session.user.id);
    if (user.isFailure()) {
      return throwOrpcFailure(user, this.logger, "newsletter");
    }
    const email = user.value?.email;
    if (!email) {
      return throwOrpcError(
        AppError.badRequest("No email address on the current account"),
        this.logger,
        "newsletter",
      );
    }
    return email;
  }
}
