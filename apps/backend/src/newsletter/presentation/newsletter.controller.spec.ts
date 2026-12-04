import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type { NewsletterStatusResponse } from "@repo/api/domains/newsletter/newsletter.schema";
import { eq, users } from "@repo/database";

import { MailchimpAdapter } from "../../common/modules/mailchimp/mailchimp.adapter";
import { AppError, failure, success } from "../../common/utils/fp-utils";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";
import { NewsletterQueueWorker } from "../application/services/newsletter-queue.worker";

// The mocked Better Auth session always resolves to this email.
const SESSION_EMAIL = "test@example.com";

describe("NewsletterController", () => {
  const testApp = TestHarness.App;
  let userId: string;
  let mailchimp: MailchimpAdapter;

  const statusPath = () => testApp.resolveOrpcPath(contract.newsletter.getStatus);
  const subscriptionPath = () => testApp.resolveOrpcPath(contract.newsletter.subscribeDirect);
  const unsubscribePath = () => testApp.resolveOrpcPath(contract.newsletter.unsubscribe);

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ email: SESSION_EMAIL });
    mailchimp = testApp.module.get(MailchimpAdapter);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("getStatus", () => {
    it("returns the live status of the session user's email", async () => {
      const spy = vi.spyOn(mailchimp, "getStatus").mockResolvedValue(success("pending"));

      const response: SuperTestResponse<NewsletterStatusResponse> = await testApp
        .get(statusPath())
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual({ status: "pending" });
      expect(spy).toHaveBeenCalledWith(SESSION_EMAIL);
    });

    it("returns 401 for anonymous callers", async () => {
      await testApp.get(statusPath()).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("returns 500 when the provider lookup fails", async () => {
      vi.spyOn(mailchimp, "getStatus").mockResolvedValue(
        failure(AppError.internal("Mailchimp unreachable")),
      );

      await testApp.get(statusPath()).withAuth(userId).expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("subscribeDirect", () => {
    it("directly subscribes the session user and returns the resulting status", async () => {
      const spy = vi.spyOn(mailchimp, "subscribeDirect").mockResolvedValue(success("subscribed"));

      const response: SuperTestResponse<NewsletterStatusResponse> = await testApp
        .post(subscriptionPath())
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual({ status: "subscribed" });
      expect(spy).toHaveBeenCalledWith(SESSION_EMAIL);
    });

    it("surfaces the pending fallback status", async () => {
      vi.spyOn(mailchimp, "subscribeDirect").mockResolvedValue(success("pending"));

      const response: SuperTestResponse<NewsletterStatusResponse> = await testApp
        .post(subscriptionPath())
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual({ status: "pending" });
    });

    it("returns 401 for anonymous callers", async () => {
      await testApp.post(subscriptionPath()).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("unsubscribe", () => {
    it("unsubscribes the session user", async () => {
      const spy = vi.spyOn(mailchimp, "unsubscribe").mockResolvedValue(success(undefined));

      const response: SuperTestResponse<NewsletterStatusResponse> = await testApp
        .delete(unsubscribePath())
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual({ status: "unsubscribed" });
      expect(spy).toHaveBeenCalledWith(SESSION_EMAIL);
    });

    it("returns 401 for anonymous callers", async () => {
      await testApp.delete(unsubscribePath()).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("a session that still holds an address the account has changed", () => {
    const CURRENT_EMAIL = "amara@wur.nl";

    beforeEach(async () => {
      await testApp.database
        .update(users)
        .set({ email: CURRENT_EMAIL })
        .where(eq(users.id, userId));
      // The change owes the newsletter a move, which its carry starts; it has run by now.
      vi.spyOn(mailchimp, "moveSubscription").mockResolvedValue(success(undefined));
      await testApp.module.get(NewsletterQueueWorker).drain();
    });

    it("reads the status of the account's current address", async () => {
      const spy = vi.spyOn(mailchimp, "getStatus").mockResolvedValue(success("subscribed"));

      await testApp.get(statusPath()).withAuth(userId).expect(StatusCodes.OK);

      expect(spy).toHaveBeenCalledExactlyOnceWith(CURRENT_EMAIL);
    });

    it("subscribes and unsubscribes the account's current address", async () => {
      const subscribe = vi
        .spyOn(mailchimp, "subscribeDirect")
        .mockResolvedValue(success("subscribed"));
      const unsubscribe = vi.spyOn(mailchimp, "unsubscribe").mockResolvedValue(success(undefined));

      await testApp.post(subscriptionPath()).withAuth(userId).expect(StatusCodes.OK);
      await testApp.delete(unsubscribePath()).withAuth(userId).expect(StatusCodes.OK);

      expect(subscribe).toHaveBeenCalledExactlyOnceWith(CURRENT_EMAIL);
      expect(unsubscribe).toHaveBeenCalledExactlyOnceWith(CURRENT_EMAIL);
    });
  });
});
