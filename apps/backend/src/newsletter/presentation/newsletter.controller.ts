import { Controller, Inject, Logger } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { newsletterContract } from "@repo/api/domains/newsletter/newsletter.contract";

import { AppError } from "../../common/utils/fp-utils";
import { throwOrpcError, throwOrpcFailure } from "../../common/utils/orpc-fp";
import { UserRepository } from "../../users/core/repositories/user.repository";
import { NEWSLETTER_PORT } from "../core/ports/newsletter.port";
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
      const result = await this.newsletter.subscribeDirect(email);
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
      const result = await this.newsletter.unsubscribe(email);
      if (result.isSuccess()) {
        return { status: "unsubscribed" as const };
      }
      return throwOrpcFailure(result, this.logger, "unsubscribe");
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
