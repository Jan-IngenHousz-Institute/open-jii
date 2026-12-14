import { Injectable } from "@nestjs/common";

import { NewsletterQueueWorker } from "../newsletter/application/services/newsletter-queue.worker";

/**
 * Disable the background worker so tests can inspect queued rows before they run.
 * Tests can still call `drain()` directly, and requests still use `startRequestAttempt()`
 * to run their own rows.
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
