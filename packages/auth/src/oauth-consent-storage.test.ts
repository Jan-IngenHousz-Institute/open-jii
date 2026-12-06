import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  db,
  eq,
  inArray,
  oauthClients,
  oauthConsents,
  profiles,
  users,
  verifications,
} from "@repo/database";

import { auth } from "./server.ts";

const { adapter } = await auth.$context;

const inTenMinutes = () => new Date(Date.now() + 10 * 60 * 1_000);

async function seedUser() {
  const [user] = await db
    .insert(users)
    .values({ name: "Researcher", email: `${randomUUID()}@example.com` })
    .returning({ id: users.id });
  return user.id;
}

async function seedClient() {
  const clientId = randomUUID();
  await db.insert(oauthClients).values({
    clientId,
    redirectUris: ["https://research-app.example/callback"],
    tokenEndpointAuthMethod: "none",
  });
  return clientId;
}

async function seedApproval(clientId: string, userId: string | null) {
  const now = new Date();
  const [approval] = await db
    .insert(oauthConsents)
    .values({
      clientId,
      userId,
      referenceId: userId ? null : randomUUID(),
      scopes: ["openid"],
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: oauthConsents.id });
  return approval.id;
}

function codeValue(userId: string, clientId: string) {
  return JSON.stringify({ type: "authorization_code", userId, query: { client_id: clientId } });
}

function codeIdentifier() {
  return createHash("sha256").update(randomUUID()).digest("base64url");
}

async function seedCode(userId: string, clientId: string) {
  const [code] = await db
    .insert(verifications)
    .values({
      identifier: codeIdentifier(),
      value: codeValue(userId, clientId),
      expiresAt: inTenMinutes(),
    })
    .returning({ id: verifications.id });
  return code.id;
}

function storedCodes(ids: string[]) {
  return db
    .select({ id: verifications.id })
    .from(verifications)
    .where(inArray(verifications.id, ids));
}

function approvalsOf(userId: string) {
  return db
    .select({ clientId: oauthConsents.clientId })
    .from(oauthConsents)
    .where(eq(oauthConsents.userId, userId));
}

function createApproval(clientId: string, userId: string) {
  const now = new Date();
  return adapter.create({
    model: "oauthConsent",
    data: { clientId, userId, scopes: ["openid"], createdAt: now, updatedAt: now },
  });
}

function createCode(clientId: string, userId: string) {
  return adapter.create({
    model: "verification",
    data: {
      identifier: codeIdentifier(),
      value: codeValue(userId, clientId),
      expiresAt: inTenMinutes(),
    },
  });
}

describe("withOAuthConsentStorage", () => {
  it("passes deletes of other records to the adapter", async () => {
    const userId = await seedUser();
    const clientId = await seedClient();
    await seedApproval(clientId, userId);
    const code = await seedCode(userId, clientId);
    const other = await seedCode(userId, clientId);

    await adapter.delete({ model: "verification", where: [{ field: "id", value: other }] });
    await adapter.delete({
      model: "oauthConsent",
      where: [{ field: "clientId", value: clientId }],
    });

    expect(await storedCodes([code, other])).toEqual([{ id: code }]);
    expect(await approvalsOf(userId)).toEqual([]);
  });

  it("removes an approval by id with only its user's unused codes for that app", async () => {
    const userId = await seedUser();
    const otherUser = await seedUser();
    const clientId = await seedClient();
    const otherApp = await seedClient();
    const approval = await seedApproval(clientId, userId);
    await seedApproval(otherApp, userId);
    const removed = [await seedCode(userId, clientId), await seedCode(userId, clientId)];
    const kept = [await seedCode(userId, otherApp), await seedCode(otherUser, clientId)];

    await adapter.delete({ model: "oauthConsent", where: [{ field: "id", value: approval }] });

    expect(await approvalsOf(userId)).toEqual([{ clientId: otherApp }]);
    expect(await storedCodes(removed)).toEqual([]);
    expect(await storedCodes(kept)).toHaveLength(kept.length);
  });

  it.each([
    { reason: "is already gone", userless: false },
    { reason: "has no user", userless: true },
  ])("leaves codes alone when the removed approval $reason", async ({ userless }) => {
    const userId = await seedUser();
    const clientId = await seedClient();
    const approval = userless ? await seedApproval(clientId, null) : randomUUID();
    const code = await seedCode(userId, clientId);

    await adapter.delete({ model: "oauthConsent", where: [{ field: "id", value: approval }] });

    expect(await storedCodes([code])).toEqual([{ id: code }]);
  });

  it("stores an approval for an open account and refuses one for a closed account", async () => {
    const userId = await seedUser();
    const closedUser = await seedUser();
    const clientId = await seedClient();
    await db.insert(profiles).values({
      userId: closedUser,
      firstName: "Closed",
      lastName: "Account",
      deletedAt: new Date(),
    });

    await createApproval(clientId, userId);
    await expect(createApproval(clientId, closedUser)).rejects.toMatchObject({
      statusCode: 403,
      body: { error: "access_denied" },
    });

    expect(await approvalsOf(userId)).toEqual([{ clientId }]);
    expect(await approvalsOf(closedUser)).toEqual([]);
  });

  it("stores a code only for an app the user has approved", async () => {
    const userId = await seedUser();
    const approvedApp = await seedClient();
    const otherApp = await seedClient();
    await seedApproval(approvedApp, userId);

    expect(await createCode(approvedApp, userId)).toMatchObject({
      value: codeValue(userId, approvedApp),
    });
    expect(await createCode(otherApp, userId)).toBeNull();
  });

  it("stores other verifications through the adapter", async () => {
    const identifier = `sign-in-otp-${randomUUID()}`;

    await adapter.create({
      model: "verification",
      data: { identifier, value: "123456", expiresAt: inTenMinutes() },
    });

    expect(
      await db
        .select({ value: verifications.value })
        .from(verifications)
        .where(eq(verifications.identifier, identifier)),
    ).toEqual([{ value: "123456" }]);
  });
});
