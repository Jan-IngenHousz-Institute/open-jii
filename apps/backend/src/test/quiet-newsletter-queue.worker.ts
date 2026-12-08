import { Injectable } from "@nestjs/common";

import { NewsletterQueueWorker } from "../newsletter/application/services/newsletter-queue.worker";

/**
 * The harness boots the whole application, so the real loop would run through the suite and
 * run rows other specs had only written, and nothing would be left for their assertions.
 * `drain()` stays real — specs call it by hand — and so does `handle()`, which a request uses
 * to run its own rows.
 */
@Injectable()
export class QuietNewsletterQueueWorker extends NewsletterQueueWorker {
  // The schedule explorer reads the decorator's metadata off the instance's own method, and an
  // override carries none, so the interval is never registered.
  override async drainOnSchedule(): Promise<void> {
    return Promise.resolve();
  }

  override nudge(): void {
    // The email change, the deletion and the routes still call it, and their specs still prove
    // the call.
  }
}
