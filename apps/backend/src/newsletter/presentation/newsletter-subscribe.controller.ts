import { Controller, Inject, Logger, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { AllowAnonymous } from "@thallesp/nestjs-better-auth";

import { newsletterContract } from "@repo/api/domains/newsletter/newsletter.contract";

import { ClientIpThrottlerGuard } from "../../common/guards/client-ip-throttler.guard";
import { ErrorCodes } from "../../common/utils/error-codes";
import { failureKind } from "../../common/utils/failure-kind";
import { NewsletterRequestService } from "../application/services/newsletter-request.service";
import { NEWSLETTER_STATUS_PORT } from "../core/ports/newsletter.port";
import type { NewsletterStatusPort } from "../core/ports/newsletter.port";
import { NewsletterOperationRepository } from "../core/repositories/newsletter-operation.repository";

/**
 * Public, unauthenticated newsletter subscribe endpoint. Rate-limited per IP
 * and enumeration-safe: it always returns the same generic response regardless
 * of whether the address is new, known, or the upsert failed.
 */
@Controller()
@AllowAnonymous()
@UseGuards(ClientIpThrottlerGuard)
@Throttle({ default: { limit: 5, ttl: 60_000 } })
export class NewsletterSubscribeController {
  private readonly logger = new Logger(NewsletterSubscribeController.name);

  constructor(
    @Inject(NEWSLETTER_STATUS_PORT) private readonly newsletter: NewsletterStatusPort,
    private readonly operations: NewsletterOperationRepository,
    private readonly requests: NewsletterRequestService,
  ) {}

  @Implement(newsletterContract.subscribe)
  subscribe() {
    return implement(newsletterContract.subscribe).handler(async ({ input }) => {
      // Enumeration-safe: every outcome (failure, or an unexpected throw) yields the
      // same generic response so membership never leaks. The sign-up queues behind a
      // move out of the same address; a given-up one is logged by the queue.
      try {
        if (!this.newsletter.isConfigured()) {
          this.logger.warn({
            msg: "Newsletter subscribe failed; returning generic response",
            operation: "subscribe",
            errorCode: ErrorCodes.MAILCHIMP_NOT_CONFIGURED,
          });
          return { success: true as const };
        }
        const written = await this.operations.writeSignUp(input.email);
        if (written.isFailure()) {
          this.logger.warn({
            msg: "Newsletter subscribe failed; returning generic response",
            operation: "subscribe",
            errorCode: written.error.code,
          });
        } else if (!(await this.requests.signUp(written.value))) {
          this.logger.warn({
            msg: "Newsletter subscribe is still queued; returning generic response",
            operation: "subscribe",
          });
        }
      } catch (error) {
        this.logger.error({
          msg: "Newsletter subscribe threw; returning generic response",
          operation: "subscribe",
          failure: failureKind(error),
        });
      }
      return { success: true as const };
    });
  }
}
