import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";

import { db, verifications } from "@repo/database";

import {
  authorizationCodeCandidates,
  authorizationCodeIdentifier,
  consentDeletionId,
  isAuthorizationCodeOf,
} from "./oauth-consent-removal.ts";

const codeIdentifier = new RegExp(authorizationCodeIdentifier);

function storedCode(userId: string, clientId: string) {
  return JSON.stringify({
    type: "authorization_code",
    query: { client_id: clientId, scope: "openid offline_access openjii:read" },
    userId,
    sessionId: "session-1",
  });
}

type DeleteInput = Parameters<typeof consentDeletionId>[0];

describe("consentDeletionId", () => {
  it.each<[string, DeleteInput]>([
    ["no operator", { model: "oauthConsent", where: [{ field: "id", value: "consent-1" }] }],
    [
      "an equality operator",
      { model: "oauthConsent", where: [{ field: "id", value: "consent-1", operator: "eq" }] },
    ],
  ])("names the approval a delete removes by id with %s", (_, input) => {
    expect(consentDeletionId(input)).toBe("consent-1");
  });

  it.each<[string, DeleteInput]>([
    ["another model", { model: "session", where: [{ field: "id", value: "consent-1" }] }],
    ["another field", { model: "oauthConsent", where: [{ field: "clientId", value: "app" }] }],
    [
      "two conditions",
      {
        model: "oauthConsent",
        where: [
          { field: "id", value: "consent-1" },
          { field: "userId", value: "user-1" },
        ],
      },
    ],
    ["a list of ids", { model: "oauthConsent", where: [{ field: "id", value: ["consent-1"] }] }],
    [
      "another operator",
      { model: "oauthConsent", where: [{ field: "id", value: "consent-1", operator: "ne" }] },
    ],
  ])("leaves a delete by %s to the adapter", (_, input) => {
    expect(consentDeletionId(input)).toBeUndefined();
  });
});

describe("authorizationCodeIdentifier", () => {
  it("matches the digest the provider stores a code under", () => {
    for (let i = 0; i < 64; i++) {
      const digest = createHash("sha256").update(randomBytes(24)).digest("base64url");
      expect(digest).toMatch(codeIdentifier);
    }
  });

  it.each([
    ["a social sign-in state", "auth-state:9f0c3a"],
    ["a digest-length value with an impossible last character", `${"a".repeat(42)}b`],
    ["a value one character short", "a".repeat(41) + "A"],
    ["a value one character long", "a".repeat(43) + "A"],
    ["a padded base64 value", `${"a".repeat(42)}=`],
  ])("does not match %s", (_, identifier) => {
    expect(identifier).not.toMatch(codeIdentifier);
  });
});

describe("isAuthorizationCodeOf", () => {
  it("recognizes a stored code for the researcher and app", () => {
    expect(isAuthorizationCodeOf(storedCode("user-1", "app"), "user-1", "app")).toBe(true);
  });

  it.each([
    ["another researcher", storedCode("user-2", "app")],
    ["another app", storedCode("user-1", "other-app")],
    [
      "another kind of verification",
      JSON.stringify({ type: "sign-in", userId: "user-1", query: { client_id: "app" } }),
    ],
    ["a value without a query", JSON.stringify({ type: "authorization_code", userId: "user-1" })],
    ["malformed JSON", '{"type":"authorization_code",'],
    ["JSON that is not an object", "null"],
  ])("rejects %s", (_, value) => {
    expect(isAuthorizationCodeOf(value, "user-1", "app")).toBe(false);
  });
});

describe("authorizationCodeCandidates", () => {
  it("narrows the query to live code digests holding the researcher's and app's ids", () => {
    const now = new Date("2026-12-02T12:00:00.000Z");
    const { sql, params } = db
      .select({ id: verifications.id })
      .from(verifications)
      .where(authorizationCodeCandidates("user-1", String.raw`research%_\app`, now))
      .toSQL();

    expect(sql).toContain('"verifications"."expires_at" >');
    expect(sql).toContain('"verifications"."identifier" ~');
    expect(sql.match(/"verifications"."value" like/g)).toHaveLength(2);
    expect(params).toEqual([
      now.toISOString(),
      authorizationCodeIdentifier,
      '%"userId":"user-1"%',
      String.raw`%"client\_id":"research\%\_\\\\app"%`,
    ]);
  });
});
