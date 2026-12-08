import { Module } from "@nestjs/common";

import { MailchimpAdapter } from "../common/modules/mailchimp/mailchimp.adapter";
import { MailchimpModule } from "../common/modules/mailchimp/mailchimp.module";
import { NewsletterQueueWorker } from "./application/services/newsletter-queue.worker";
import { NewsletterRequestService } from "./application/services/newsletter-request.service";
import { NEWSLETTER_STATUS_PORT, NEWSLETTER_WRITE_PORT } from "./core/ports/newsletter.port";
import { NewsletterOperationRepository } from "./core/repositories/newsletter-operation.repository";

/**
 * The newsletter's queue, shared by the routes that change a subscription and by the account's
 * email change and deletion. The write port is provided here and not exported: the queue's
 * worker is the only caller of the provider's writes.
 */
@Module({
  imports: [MailchimpModule],
  providers: [
    NewsletterOperationRepository,
    NewsletterQueueWorker,
    NewsletterRequestService,
    { provide: NEWSLETTER_STATUS_PORT, useExisting: MailchimpAdapter },
    { provide: NEWSLETTER_WRITE_PORT, useExisting: MailchimpAdapter },
  ],
  exports: [
    NewsletterOperationRepository,
    NewsletterQueueWorker,
    NewsletterRequestService,
    NEWSLETTER_STATUS_PORT,
  ],
})
export class NewsletterQueueModule {}
