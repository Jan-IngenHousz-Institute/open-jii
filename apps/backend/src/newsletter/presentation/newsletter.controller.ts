import { Controller, Inject, Logger } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { newsletterContract } from "@repo/api/domains/newsletter/newsletter.contract";

import { ErrorCodes } from "../../common/utils/error-codes";
import { AppError } from "../../common/utils/fp-utils";
import { throwOrpcError, throwOrpcFailure } from "../../common/utils/orpc-fp";
import { UserRepository } from "../../users/core/repositories/user.repository";
import { NewsletterRequestService } from "../application/services/newsletter-request.service";
import { NEWSLETTER_STATUS_PORT } from "../core/ports/newsletter.port";
import type { NewsletterStatusPort } from "../core/ports/newsletter.port";
import { NewsletterOperationRepository } from "../core/repositories/newsletter-operation.repository";

/**
 * Authenticated newsletter endpoints. All operate on the signed-in account's own
 * email only; Mailchimp is the source of truth for the reported status.
 */
@Controller()
export class NewsletterController {
  private readonly logger = new Logger(NewsletterController.name);

  constructor(
    @Inject(NEWSLETTER_STATUS_PORT) private readonly newsletter: NewsletterStatusPort,
    private readonly userRepository: UserRepository,
    private readonly operations: NewsletterOperationRepository,
    private readonly requests: NewsletterRequestService,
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

  /** Answers what Mailchimp accepted for the current address; the other addresses follow. */
  @Implement(newsletterContract.subscribeDirect)
  subscribeDirect(@Session() session: UserSession) {
    return implement(newsletterContract.subscribeDirect).handler(async () => {
      if (!this.newsletter.isConfigured()) {
        return this.notConfigured("subscribeDirect");
      }
      const written = await this.operations.writeChoice(session.user.id, "subscribe");
      if (written.isFailure()) {
        return throwOrpcFailure(written, this.logger, "subscribeDirect");
      }
      if (written.value === null) {
        return this.noAccount("subscribeDirect");
      }

      const answered = await this.requests.answer(
        written.value,
        false,
        ErrorCodes.MAILCHIMP_SUBSCRIBE_FAILED,
      );
      if (answered.isFailure()) {
        return throwOrpcFailure(answered, this.logger, "subscribeDirect");
      }
      const status = answered.value;
      if (status !== "subscribed" && status !== "pending") {
        return throwOrpcError(
          AppError.internal(
            "The newsletter service could not be reached",
            ErrorCodes.MAILCHIMP_SUBSCRIBE_FAILED,
          ),
          this.logger,
          "subscribeDirect",
        );
      }

      this.logger.log({
        msg: "Newsletter direct subscribe",
        operation: "subscribeDirect",
        status,
      });
      return { status };
    });
  }

  /** Answers once every address the account's rows name is unsubscribed. */
  @Implement(newsletterContract.unsubscribe)
  unsubscribe(@Session() session: UserSession) {
    return implement(newsletterContract.unsubscribe).handler(async () => {
      if (!this.newsletter.isConfigured()) {
        return this.notConfigured("unsubscribe");
      }
      const written = await this.operations.writeChoice(session.user.id, "unsubscribe");
      if (written.isFailure()) {
        return throwOrpcFailure(written, this.logger, "unsubscribe");
      }
      if (written.value === null) {
        return this.noAccount("unsubscribe");
      }

      const answered = await this.requests.answer(
        written.value,
        true,
        ErrorCodes.MAILCHIMP_UNSUBSCRIBE_FAILED,
      );
      if (answered.isFailure()) {
        return throwOrpcFailure(answered, this.logger, "unsubscribe");
      }
      return { status: "unsubscribed" as const };
    });
  }

  /** As the provider answered before the queue, in an environment without a newsletter. */
  private notConfigured(operation: string): never {
    return throwOrpcError(
      AppError.internal("Newsletter is not configured", ErrorCodes.MAILCHIMP_NOT_CONFIGURED),
      this.logger,
      operation,
    );
  }

  private noAccount(operation: string): never {
    return throwOrpcError(
      AppError.badRequest("No email address on the current account"),
      this.logger,
      operation,
    );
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
