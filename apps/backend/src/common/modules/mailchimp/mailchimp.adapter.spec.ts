import type { HttpService } from "@nestjs/axios";
import { createHash } from "crypto";

import { ErrorCodes } from "../../utils/error-codes";
import { assertFailure, assertSuccess } from "../../utils/fp-utils";
import type { Result } from "../../utils/fp-utils";
import type { MailchimpConfigService } from "./config/config.service";
import type { MailchimpCommunityKind } from "./config/config.types";
import { MailchimpAdapter } from "./mailchimp.adapter";

const SERVER_PREFIX = "us1";
const AUDIENCE_ID = "test-audience-id";
const API_KEY = "test-mailchimp-api-key";
const COMMUNITY_ID = "community-interest-id";
const MERGE_FIELD_ID = "MMERGE10";
const COMMUNITY_NAME = "Community";
const EMAIL = "Person@Example.com";

const expectedHash = createHash("md5").update(EMAIL.toLowerCase()).digest("hex");
const expectedMemberUrl = `https://${SERVER_PREFIX}.api.mailchimp.com/3.0/lists/${AUDIENCE_ID}/members/${expectedHash}`;

interface MockAxiosRef {
  put: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  patch: ReturnType<typeof vi.fn>;
  post: ReturnType<typeof vi.fn>;
}

type RequestCall = [
  string,
  Record<string, unknown>,
  { auth: { username: string; password: string } },
];

const putCall = (axiosRef: MockAxiosRef, index: number): RequestCall =>
  axiosRef.put.mock.calls[index] as RequestCall;

function buildConfig(kind: MailchimpCommunityKind, isConfigured = true): MailchimpConfigService {
  return {
    isConfigured,
    apiKey: API_KEY,
    serverPrefix: SERVER_PREFIX,
    audienceId: AUDIENCE_ID,
    communityKind: kind,
    communityId: kind === "merge_field" ? MERGE_FIELD_ID : COMMUNITY_ID,
    communityName: COMMUNITY_NAME,
    baseUrl: `https://${SERVER_PREFIX}.api.mailchimp.com/3.0`,
  } as unknown as MailchimpConfigService;
}

function buildAdapter(kind: MailchimpCommunityKind = "group", isConfigured = true) {
  const axiosRef: MockAxiosRef = {
    put: vi.fn().mockResolvedValue({ data: {} }),
    get: vi.fn().mockResolvedValue({ data: { status: "subscribed" } }),
    patch: vi.fn().mockResolvedValue({ data: {} }),
    post: vi.fn().mockResolvedValue({ data: {} }),
  };
  const httpService = { axiosRef } as unknown as HttpService;
  const adapter = new MailchimpAdapter(buildConfig(kind, isConfigured), httpService);
  return { adapter, axiosRef };
}

function axiosError(status: number, data: unknown) {
  return { isAxiosError: true, message: `HTTP ${status}`, response: { status, data } };
}

// Shape Mailchimp returns after an address was permanently deleted ("forgotten").
const forgottenEmailError = () =>
  axiosError(400, {
    title: "Forgotten Email Not Subscribed",
    detail:
      "person@example.com was permanently deleted and cannot be re-imported. " +
      "The contact must re-subscribe to get back on the list.",
  });

describe("MailchimpAdapter", () => {
  describe("subscribePending", () => {
    it("upserts a pending member with the Community interest group when the address is unknown", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockRejectedValue(axiosError(404, { title: "Resource Not Found" }));

      const result = await adapter.subscribePending(EMAIL);

      assertSuccess(result);
      expect(axiosRef.put).toHaveBeenCalledTimes(1);
      const [url, body, config] = putCall(axiosRef, 0);
      expect(url).toBe(expectedMemberUrl);
      expect(body).toMatchObject({
        email_address: EMAIL,
        status_if_new: "pending",
        status: "pending",
        interests: { [COMMUNITY_ID]: true },
      });
      expect(config).toMatchObject({ auth: { username: "anystring", password: API_KEY } });
      expect(axiosRef.post).not.toHaveBeenCalled();
    });

    it("applies the Community tag via the tags endpoint (no interests in the body)", async () => {
      const { adapter, axiosRef } = buildAdapter("tag");
      axiosRef.get.mockRejectedValue(axiosError(404, { title: "Resource Not Found" }));

      const result = await adapter.subscribePending(EMAIL);

      assertSuccess(result);
      const [, body] = putCall(axiosRef, 0);
      expect(body).not.toHaveProperty("interests");
      expect(axiosRef.post).toHaveBeenCalledWith(
        `${expectedMemberUrl}/tags`,
        { tags: [{ name: COMMUNITY_NAME, status: "active" }] },
        expect.objectContaining({ auth: { username: "anystring", password: API_KEY } }),
      );
    });

    it("includes the Community merge field when upserting an unknown member", async () => {
      const { adapter, axiosRef } = buildAdapter("merge_field");
      axiosRef.get.mockRejectedValue(axiosError(404, { title: "Resource Not Found" }));

      const result = await adapter.subscribePending(EMAIL);

      assertSuccess(result);
      const [, body] = putCall(axiosRef, 0);
      expect(body).toMatchObject({
        status_if_new: "pending",
        status: "pending",
        merge_fields: { [MERGE_FIELD_ID]: COMMUNITY_NAME },
      });
      expect(body).not.toHaveProperty("interests");
      expect(axiosRef.patch).not.toHaveBeenCalled();
      expect(axiosRef.post).not.toHaveBeenCalled();
    });

    it("preserves subscribed status and patches only the Community interest group", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockResolvedValue({ data: { status: "subscribed" } });

      const result = await adapter.subscribePending(EMAIL);

      assertSuccess(result);
      expect(axiosRef.put).not.toHaveBeenCalled();
      expect(axiosRef.patch).toHaveBeenCalledWith(
        expectedMemberUrl,
        { interests: { [COMMUNITY_ID]: true } },
        expect.objectContaining({ auth: { username: "anystring", password: API_KEY } }),
      );
      expect(axiosRef.post).not.toHaveBeenCalled();
    });

    it("preserves subscribed status and patches only the Community merge field", async () => {
      const { adapter, axiosRef } = buildAdapter("merge_field");
      axiosRef.get.mockResolvedValue({ data: { status: "subscribed" } });

      const result = await adapter.subscribePending(EMAIL);

      assertSuccess(result);
      expect(axiosRef.put).not.toHaveBeenCalled();
      expect(axiosRef.patch).toHaveBeenCalledWith(
        expectedMemberUrl,
        { merge_fields: { [MERGE_FIELD_ID]: COMMUNITY_NAME } },
        expect.objectContaining({ auth: { username: "anystring", password: API_KEY } }),
      );
      expect(axiosRef.post).not.toHaveBeenCalled();
    });

    it("preserves subscribed status and applies the Community tag", async () => {
      const { adapter, axiosRef } = buildAdapter("tag");
      axiosRef.get.mockResolvedValue({ data: { status: "subscribed" } });

      const result = await adapter.subscribePending(EMAIL);

      assertSuccess(result);
      expect(axiosRef.put).not.toHaveBeenCalled();
      expect(axiosRef.patch).not.toHaveBeenCalled();
      expect(axiosRef.post).toHaveBeenCalledWith(
        `${expectedMemberUrl}/tags`,
        { tags: [{ name: COMMUNITY_NAME, status: "active" }] },
        expect.objectContaining({ auth: { username: "anystring", password: API_KEY } }),
      );
    });

    it("returns failure when subscribed-member classification fails", async () => {
      const { adapter, axiosRef } = buildAdapter("merge_field");
      axiosRef.get.mockResolvedValue({ data: { status: "subscribed" } });
      axiosRef.patch.mockRejectedValue(axiosError(500, { detail: "classification failed" }));

      const result = await adapter.subscribePending(EMAIL);

      assertFailure(result);
      expect(axiosRef.put).not.toHaveBeenCalled();
    });

    it("re-enters the pending flow for a previously unsubscribed member", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockResolvedValue({ data: { status: "unsubscribed" } });

      const result = await adapter.subscribePending(EMAIL);

      assertSuccess(result);
      expect(axiosRef.put).toHaveBeenCalledTimes(1);
      const [, body] = putCall(axiosRef, 0);
      expect(body).toMatchObject({ status_if_new: "pending", status: "pending" });
    });

    it("re-issues the pending upsert for a member already in pending state", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockResolvedValue({ data: { status: "pending" } });

      const result = await adapter.subscribePending(EMAIL);

      assertSuccess(result);
      expect(axiosRef.put).toHaveBeenCalledTimes(1);
      const [, body] = putCall(axiosRef, 0);
      expect(body).toMatchObject({ status_if_new: "pending", status: "pending" });
    });

    it("returns failure without upserting when the status lookup fails", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockRejectedValue(axiosError(500, { detail: "lookup boom" }));

      const result = await adapter.subscribePending(EMAIL);

      assertFailure(result);
      expect(axiosRef.put).not.toHaveBeenCalled();
    });

    it("returns failure when the upsert request fails", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockRejectedValue(axiosError(404, { title: "Resource Not Found" }));
      axiosRef.put.mockRejectedValue(axiosError(500, { detail: "boom" }));

      const result = await adapter.subscribePending(EMAIL);

      assertFailure(result);
    });

    it("surfaces the forgotten-email code when the pending upsert is rejected", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockRejectedValue(axiosError(404, { title: "Resource Not Found" }));
      axiosRef.put.mockRejectedValue(forgottenEmailError());

      const result = await adapter.subscribePending(EMAIL);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.MAILCHIMP_FORGOTTEN_EMAIL);
    });
  });

  describe("subscribeDirect", () => {
    it("says the member was written when only the Community tag that follows it fails", async () => {
      const { adapter, axiosRef } = buildAdapter("tag");
      axiosRef.post.mockRejectedValue(axiosError(503, { detail: "busy" }));

      const result = await adapter.subscribeDirect(EMAIL);

      assertFailure(result);
      expect(axiosRef.put).toHaveBeenCalledTimes(1);
      expect(result.error.details).toEqual({
        reached: true,
        httpStatus: 503,
        contactWritten: true,
      });
    });

    it("does not say the member was written when writing it fails", async () => {
      const { adapter, axiosRef } = buildAdapter("tag");
      axiosRef.put.mockRejectedValue(axiosError(503, { detail: "busy" }));

      const result = await adapter.subscribeDirect(EMAIL);

      assertFailure(result);
      expect(result.error.details).toEqual({ reached: true, httpStatus: 503 });
      expect(axiosRef.post).not.toHaveBeenCalled();
    });

    it("upserts a subscribed member and returns subscribed", async () => {
      const { adapter, axiosRef } = buildAdapter("group");

      const result = await adapter.subscribeDirect(EMAIL);

      assertSuccess(result);
      expect(result.value).toBe("subscribed");
      const [, body] = putCall(axiosRef, 0);
      expect(body).toMatchObject({ status_if_new: "subscribed", status: "subscribed" });
    });

    it("includes the Community merge field in a direct subscribed upsert", async () => {
      const { adapter, axiosRef } = buildAdapter("merge_field");

      const result = await adapter.subscribeDirect(EMAIL);

      assertSuccess(result);
      expect(result.value).toBe("subscribed");
      const [, body] = putCall(axiosRef, 0);
      expect(body).toMatchObject({
        status_if_new: "subscribed",
        status: "subscribed",
        merge_fields: { [MERGE_FIELD_ID]: COMMUNITY_NAME },
      });
      expect(body).not.toHaveProperty("interests");
    });

    it("falls back to pending when Mailchimp rejects with a compliance state", async () => {
      const { adapter, axiosRef } = buildAdapter("merge_field");
      axiosRef.put
        .mockRejectedValueOnce(axiosError(400, { title: "Member In Compliance State" }))
        .mockResolvedValueOnce({ data: {} });

      const result = await adapter.subscribeDirect(EMAIL);

      assertSuccess(result);
      expect(result.value).toBe("pending");
      expect(axiosRef.put).toHaveBeenCalledTimes(2);
      const [, secondBody] = putCall(axiosRef, 1);
      expect(secondBody).toMatchObject({
        status_if_new: "pending",
        status: "pending",
        merge_fields: { [MERGE_FIELD_ID]: COMMUNITY_NAME },
      });
    });

    it("returns failure for a non-compliance error", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.put.mockRejectedValue(axiosError(500, { detail: "server error" }));

      const result = await adapter.subscribeDirect(EMAIL);

      assertFailure(result);
      expect(axiosRef.put).toHaveBeenCalledTimes(1);
    });

    it("surfaces the forgotten-email code without a pending fallback", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.put.mockRejectedValue(forgottenEmailError());

      const result = await adapter.subscribeDirect(EMAIL);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.MAILCHIMP_FORGOTTEN_EMAIL);
      // The forgotten-email 400 is not a compliance state, so no pending retry.
      expect(axiosRef.put).toHaveBeenCalledTimes(1);
    });
  });

  describe("domain error-code propagation", () => {
    it("carries the operation code and the mapped HTTP status through toFailure", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.put.mockRejectedValue(axiosError(500, { detail: "server error" }));

      const result = await adapter.subscribeDirect(EMAIL);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.MAILCHIMP_SUBSCRIBE_FAILED);
      expect(result.error.statusCode).toBe(500);
      expect(result.error.message).toContain("Mailchimp");
    });

    it("maps getStatus failures to the status code", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockRejectedValue(axiosError(500, { detail: "boom" }));

      const result = await adapter.getStatus(EMAIL);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.MAILCHIMP_STATUS_FAILED);
    });

    it("maps unsubscribe failures to the unsubscribe code", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.patch.mockRejectedValue(axiosError(500, { detail: "boom" }));

      const result = await adapter.unsubscribe(EMAIL);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.MAILCHIMP_UNSUBSCRIBE_FAILED);
    });

    it("maps deleteMember failures to the delete code", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.post.mockRejectedValue(axiosError(500, { detail: "boom" }));

      const result = await adapter.deleteMember(EMAIL);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.MAILCHIMP_DELETE_FAILED);
    });
  });

  describe("getStatus", () => {
    it.each([
      ["subscribed", "subscribed"],
      ["pending", "pending"],
      ["unsubscribed", "unsubscribed"],
      ["cleaned", "unsubscribed"],
      ["transactional", "unsubscribed"],
      ["archived", "unsubscribed"],
    ])("maps Mailchimp status %s to %s", async (mailchimpStatus, expected) => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockResolvedValue({ data: { status: mailchimpStatus } });

      const result = await adapter.getStatus(EMAIL);

      assertSuccess(result);
      expect(result.value).toBe(expected);
      expect(axiosRef.get).toHaveBeenCalledWith(expectedMemberUrl, expect.anything());
    });

    it("fails closed for an unknown provider status instead of guessing", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockResolvedValue({ data: { status: "quantum-superposition" } });

      const result = await adapter.getStatus(EMAIL);

      assertFailure(result);
    });

    it("fails closed when the response is missing a status field", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockResolvedValue({ data: {} });

      const result = await adapter.getStatus(EMAIL);

      assertFailure(result);
    });

    it("returns none when the member does not exist", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockRejectedValue(axiosError(404, { title: "Resource Not Found" }));

      const result = await adapter.getStatus(EMAIL);

      assertSuccess(result);
      expect(result.value).toBe("none");
    });

    it("returns failure on non-404 errors", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.get.mockRejectedValue(axiosError(500, { detail: "boom" }));

      const result = await adapter.getStatus(EMAIL);

      assertFailure(result);
    });
  });

  describe("unsubscribe", () => {
    it("patches the member to unsubscribed", async () => {
      const { adapter, axiosRef } = buildAdapter("group");

      const result = await adapter.unsubscribe(EMAIL);

      assertSuccess(result);
      expect(result.value).toBe("contact");
      expect(axiosRef.patch).toHaveBeenCalledWith(
        expectedMemberUrl,
        { status: "unsubscribed" },
        expect.anything(),
      );
    });

    it("treats a missing member as a successful no-op", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.patch.mockRejectedValue(axiosError(404, { title: "Resource Not Found" }));

      const result = await adapter.unsubscribe(EMAIL);

      assertSuccess(result);
      expect(result.value).toBe("nothing");
    });
  });

  describe("deleteMember", () => {
    it("permanently deletes the member", async () => {
      const { adapter, axiosRef } = buildAdapter("group");

      const result = await adapter.deleteMember(EMAIL);

      assertSuccess(result);
      expect(axiosRef.post).toHaveBeenCalledWith(
        `${expectedMemberUrl}/actions/delete-permanent`,
        undefined,
        expect.anything(),
      );
    });

    it("treats a missing member as already erased", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      axiosRef.post.mockRejectedValue(axiosError(404, { title: "Resource Not Found" }));

      const result = await adapter.deleteMember(EMAIL);

      assertSuccess(result);
    });
  });

  describe("moveSubscription", () => {
    const NEW_EMAIL = "Person@New.example";
    const newMemberUrl = `https://${SERVER_PREFIX}.api.mailchimp.com/3.0/lists/${AUDIENCE_ID}/members/${createHash("md5").update(NEW_EMAIL.toLowerCase()).digest("hex")}`;

    /** Answers the status lookups, the old address's first and then the new one's. */
    function withStatuses(axiosRef: MockAxiosRef, ...answers: unknown[]) {
      for (const answer of answers) {
        if (typeof answer === "string") {
          axiosRef.get.mockResolvedValueOnce({ data: { status: answer } });
        } else {
          axiosRef.get.mockRejectedValueOnce(answer);
        }
      }
    }

    it("changes a subscribed contact's address in place when the new one is not a member", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      withStatuses(axiosRef, "subscribed", axiosError(404, { title: "Resource Not Found" }));

      const result = await adapter.moveSubscription(EMAIL, NEW_EMAIL);

      assertSuccess(result);
      expect(result.value).toBe("moved");
      expect(axiosRef.get).toHaveBeenCalledWith(newMemberUrl, expect.anything());
      expect(axiosRef.patch).toHaveBeenCalledExactlyOnceWith(
        expectedMemberUrl,
        { email_address: NEW_EMAIL },
        expect.anything(),
      );
      expect(axiosRef.put).not.toHaveBeenCalled();
    });

    it.each(["subscribed", "pending", "unsubscribed"])(
      "unsubscribes the old address and leaves a new one that is %s alone",
      async (newStatus) => {
        const { adapter, axiosRef } = buildAdapter("group");
        withStatuses(axiosRef, "subscribed", newStatus);

        const result = await adapter.moveSubscription(EMAIL, NEW_EMAIL);

        assertSuccess(result);
        expect(result.value).toBe("contact");
        expect(axiosRef.patch).toHaveBeenCalledExactlyOnceWith(
          expectedMemberUrl,
          { status: "unsubscribed" },
          expect.anything(),
        );
        expect(axiosRef.put).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["pending", "pending", "contact"],
      ["unsubscribed", "unsubscribed", "contact"],
      ["not a member", axiosError(404, { title: "Resource Not Found" }), "nothing"],
    ])("does nothing when the old address is %s", async (_label, oldStatus, left) => {
      const { adapter, axiosRef } = buildAdapter("group");
      withStatuses(axiosRef, oldStatus, axiosError(404, { title: "Resource Not Found" }));

      const result = await adapter.moveSubscription(EMAIL, NEW_EMAIL);

      assertSuccess(result);
      expect(result.value).toBe(left);
      expect(axiosRef.get).toHaveBeenCalledTimes(1);
      expect(axiosRef.patch).not.toHaveBeenCalled();
      expect(axiosRef.put).not.toHaveBeenCalled();
    });

    it("fails as not configured, without a call, when Mailchimp is not configured", async () => {
      const { adapter, axiosRef } = buildAdapter("group", false);

      const result = await adapter.moveSubscription(EMAIL, NEW_EMAIL);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.MAILCHIMP_NOT_CONFIGURED);
      expect(axiosRef.get).not.toHaveBeenCalled();
      expect(axiosRef.patch).not.toHaveBeenCalled();
    });

    it("fails when the move is refused", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      withStatuses(axiosRef, "subscribed", axiosError(404, { title: "Resource Not Found" }));
      axiosRef.patch.mockRejectedValue(axiosError(400, { detail: "invalid" }));

      const result = await adapter.moveSubscription(EMAIL, NEW_EMAIL);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.MAILCHIMP_SUBSCRIBE_FAILED);
    });

    it("fails when a status cannot be read", async () => {
      const { adapter, axiosRef } = buildAdapter("group");
      withStatuses(axiosRef, "subscribed", axiosError(500, { detail: "boom" }));

      const result = await adapter.moveSubscription(EMAIL, NEW_EMAIL);

      assertFailure(result);
      expect(axiosRef.patch).not.toHaveBeenCalled();
    });
  });

  describe("when Mailchimp is not configured", () => {
    it("returns failure from every operation without making any HTTP call", async () => {
      const { adapter, axiosRef } = buildAdapter("group", false);

      const results: Result<unknown>[] = [
        await adapter.subscribePending(EMAIL),
        await adapter.subscribeDirect(EMAIL),
        await adapter.unsubscribe(EMAIL),
        await adapter.getStatus(EMAIL),
        await adapter.deleteMember(EMAIL),
        await adapter.moveSubscription(EMAIL, "other@example.com"),
      ];

      for (const result of results) {
        assertFailure(result);
      }
      expect(axiosRef.get).not.toHaveBeenCalled();
      expect(axiosRef.put).not.toHaveBeenCalled();
      expect(axiosRef.patch).not.toHaveBeenCalled();
      expect(axiosRef.post).not.toHaveBeenCalled();
    });
  });
});
