import { and, eq, sql } from "drizzle-orm";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { hostedJobFixture } from "../../../../../scripts/hosted-fixture.ts";
import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { executeWorkflow } from "../../../equipment/application/services/register-workflow.server.ts";
import { executeRequest } from "../../../equipment/application/services/request-commands.server.ts";
import { hasCurrentAdmission } from "../../../identity/infrastructure/repositories/admission.repository.server.ts";
import { notificationEvents, requestNotificationEvents } from "../../core/models/notification.ts";
import { configuredDelivery } from "../../infrastructure/adapters/notification-delivery.server.ts";
import { deliverOutbox } from "../use-cases/deliver-outbox/deliver-outbox.server.ts";
import { pruneNotifications } from "../use-cases/prune-notifications/prune-notifications.server.ts";
import { queueNotificationTest } from "../use-cases/queue-notification-test/queue-notification-test.server.ts";
import { readNotificationSettings } from "../use-cases/read-notification-settings/read-notification-settings.server.ts";
import { saveEmailPreference } from "../use-cases/save-email-preference/save-email-preference.server.ts";
import { saveNotificationSettings } from "../use-cases/save-notification-settings/save-notification-settings.server.ts";
import { startNotificationWorker } from "./notification-worker.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let webhook: Server;
let endpoint: string;
let personId: string;
let locationId: string;
let typeId: string;
let failures = 0;
const received: { channel: string; body: Record<string, unknown> }[] = [];
const actor = { id: "notification-admin", role: "admin" };
const scientist = { id: "notification-scientist", role: "user" };
const env = {
  NOTIFICATIONS_ENCRYPTION_KEY: "12".repeat(32),
  AUTH_PROVIDERS: "github",
  AUTH_GITHUB_CLIENT_ID: "fixture-client",
  AUTH_GITHUB_CLIENT_SECRET: "fixture-secret",
  AUTH_GITHUB_ALLOWED_IDS: "90000101,123",
  NOTIFICATIONS_EMAIL_ADAPTER: "console",
  BETTER_AUTH_URL: "https://localhost:3100",
};
const at = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
const delivery = () =>
  configuredDelivery(store.db, env, async (url, init) => {
    const target = new URL(String(url));
    expect(["hooks.slack.com", "discord.com"]).toContain(target.hostname);
    expect(init?.redirect).toBe("error");
    return fetch(
      `${endpoint}/${target.hostname === "hooks.slack.com" ? "slack" : "discord"}`,
      init,
    );
  });
async function configure(channel: "slack" | "discord" | "email") {
  await saveNotificationSettings(
    store.db,
    actor,
    {
      channel,
      enabled: true,
      events: notificationEvents,
      webhook:
        channel === "slack"
          ? "https://hooks.slack.com/services/T123/B456/syntheticSecret"
          : channel === "discord"
            ? "https://discord.com/api/webhooks/123/syntheticSecret"
            : "",
    },
    env,
  );
}
async function request(quantity = 1) {
  const result = await executeRequest(store.db, actor, {
    action: "createRequest",
    requesterPersonId: personId,
    typeId,
    locationId,
    quantity,
    startsAt: at(1),
    endsAt: at(3),
  });
  if (!("id" in result)) throw new Error("Request not created");
  return result.id;
}
async function queue() {
  const [row] = await store.db
    .insert(s.notificationOutbox)
    .values({
      channel: "slack",
      availableAt: new Date(0),
      message: {
        event: "test",
        requestId: null,
        items: "No equipment",
        startsAt: "",
        endsAt: "",
      },
    })
    .returning();
  return row;
}
beforeAll(async () => {
  store = await testDatabase();
  await store.db.insert(s.user).values([
    {
      ...actor,
      name: "Admin",
      accessStatus: "approved",
      email: "admin@example.invalid",
      emailVerified: true,
    },
    {
      ...scientist,
      name: "Scientist",
      accessStatus: "approved",
      email: "scientist@example.invalid",
      emailVerified: true,
    },
    {
      id: "unverified-admin",
      name: "Unverified",
      email: "unverified@example.invalid",
      role: "admin",
      emailVerified: false,
    },
  ]);
  await store.db.insert(s.account).values([
    {
      id: "notification-admin-account",
      userId: actor.id,
      providerId: "github",
      accountId: "90000101",
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      id: "notification-scientist-account",
      userId: scientist.id,
      providerId: "github",
      accountId: "123",
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ]);
  const [person] = await store.db
    .insert(s.people)
    .values({ name: "Scientist", email: "scientist@example.invalid" })
    .returning();
  personId = person.id;
  const [place] = await store.db
    .insert(s.locations)
    .values({ name: "JII", address: "Lab", kind: "institute" })
    .returning();
  locationId = place.id;
  const [type] = await store.db
    .insert(s.assetTypes)
    .values({
      key: "notification-fixture",
      name: "Fixture instrument",
      labelPrefix: "NOT",
    })
    .returning();
  typeId = type.id;
  webhook = createServer((req, res) => {
    async function respond() {
      let body = "";
      for await (const chunk of req) body += chunk;
      received.push({ channel: req.url ?? "", body: JSON.parse(body) });
      if (failures > 0) {
        failures--;
        res.statusCode = 503;
      }
      res.end("{}");
    }
    void respond().catch(() => res.destroy());
  });
  webhook.listen(0, "127.0.0.1");
  await once(webhook, "listening");
  const address = webhook.address();
  if (!address || typeof address === "string") throw new Error("No mock webhook address");
  endpoint = `http://127.0.0.1:${address.port}`;
});
beforeEach(async () => {
  await store.db.delete(s.notificationOutbox);
  await store.db.delete(s.notificationSettings);
  await store.db.delete(s.notificationPreferences);
  failures = 0;
  received.length = 0;
});
afterAll(async () => {
  webhook?.close();
  await store?.dispose();
});
it("sends Slack and Discord payloads through HTTP for all six request events, retries a failed webhook and keeps the request committed", async () => {
  await configure("slack");
  await configure("discord");
  const id = await request(2);
  failures = 1;
  const now = new Date(Date.now() + 1000);
  await deliverOutbox(store, delivery(), now, 5, () => now);
  const [failed] = await store.db
    .select()
    .from(s.notificationOutbox)
    .where(eq(s.notificationOutbox.status, "pending"));
  expect(failed.attempts).toBe(1);
  expect(failed.availableAt.getTime()).toBe(now.getTime() + 30000);
  expect(failed.lastError).not.toContain("syntheticSecret");
  expect((await store.db.select().from(s.requests).where(eq(s.requests.id, id)))[0].status).toBe(
    "requested",
  );
  expect(
    await store.db
      .select()
      .from(s.events)
      .where(
        and(eq(s.events.kind, "request_created"), sql`${s.events.payload}->>'requestId' = ${id}`),
      ),
  ).toHaveLength(1);
  expect(await deliverOutbox(store, delivery(), new Date(now.getTime() + 29000))).toBe(0);
  await deliverOutbox(store, delivery(), new Date(now.getTime() + 30001));
  await executeRequest(store.db, actor, {
    action: "decideRequest",
    id,
    decision: "approved",
  });
  const roots = await store.db
    .insert(s.assets)
    .values(
      [1, 2].map((n) => ({
        assetTag: `NOT-${n}`,
        typeId,
        serialNumber: `fixture-${n}`,
      })),
    )
    .returning();
  for (const root of roots)
    await executeWorkflow(store.db, actor, {
      action: "allocate",
      tags: [root.assetTag],
      personId,
      locationId,
      requestId: id,
    });
  const declined = await request();
  await executeRequest(store.db, actor, {
    action: "decideRequest",
    id: declined,
    decision: "declined",
  });
  const cancelled = await request();
  await executeRequest(store.db, actor, {
    action: "decideRequest",
    id: cancelled,
    decision: "cancelled",
  });
  while (await deliverOutbox(store, delivery(), new Date(Date.now() + 60000))) {
    /* drain bounded batches */
  }
  const rows = await store.db.select().from(s.notificationOutbox);
  expect(rows).toHaveLength(16);
  expect(rows.every((row) => row.status === "sent")).toBe(true);
  expect(rows.find((row) => row.id === failed.id)?.attempts).toBe(2);
  for (const event of requestNotificationEvents.filter(
    (event) => event !== "access_requested" && event !== "contact_linked",
  ))
    for (const channel of ["slack", "discord"]) {
      const eventRow = rows.find((row) => row.message.event === event && row.channel === channel);
      expect(eventRow).toBeDefined();
      expect(eventRow?.eventId).not.toBeNull();
    }
  expect(
    received
      .filter((row) => row.channel === "/slack")
      .every((row) => Array.isArray(row.body.blocks)),
  ).toBe(true);
  expect(
    received
      .filter((row) => row.channel === "/discord")
      .every((row) => Array.isArray(row.body.embeds)),
  ).toBe(true);
  expect(JSON.stringify(received)).toContain(`q=${id}`);
  expect(JSON.stringify(received)).toContain("Fixture instrument");
  expect(JSON.stringify(received)).not.toContain("Scientist");
  expect(JSON.stringify(received)).not.toContain("JII, Lab");
  expect(JSON.stringify(received)).not.toContain("scientist@example.invalid");
  for (const row of rows)
    expect(Object.keys(row.message).sort()).toEqual([
      "endsAt",
      "event",
      "items",
      "requestId",
      "startsAt",
    ]);
});
it("rolls back request and audit writes when the outbox cannot be written", async () => {
  await configure("slack");
  const before = await store.db.select().from(s.requests);
  const eventsBefore = await store.db.select().from(s.events);
  await store.client.unsafe(
    "CREATE FUNCTION reject_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'outbox refused'; END $$; CREATE TRIGGER reject_notification BEFORE INSERT ON notification_outbox FOR EACH ROW EXECUTE FUNCTION reject_notification()",
  );
  try {
    await expect(request()).rejects.toThrow();
  } finally {
    await store.client.unsafe(
      "DROP TRIGGER reject_notification ON notification_outbox; DROP FUNCTION reject_notification()",
    );
  }
  expect(await store.db.select().from(s.requests)).toHaveLength(before.length);
  expect(await store.db.select().from(s.events)).toHaveLength(eventsBefore.length);
});
it("claims concurrently without duplicate delivery, recovers an abandoned lease and fences stale completion", async () => {
  const row = await queue();
  let release: () => void = () => {};
  let entered: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const now = new Date();
  const old = deliverOutbox(
    store,
    async () => {
      entered();
      await gate;
      return "sent";
    },
    now,
  );
  await started;
  expect(
    await deliverOutbox(
      store,
      async () => {
        throw new Error("must not run");
      },
      now,
    ),
  ).toBe(0);
  // A recovery claimant may replace the lease, but delivery now shares the
  // privacy lock and waits for the active provider call before continuing.
  const recovered = deliverOutbox(store, async () => "skipped", new Date(now.getTime() + 120001));
  // Wait for the recovery claim to be durable before releasing the old send.
  for (let attempts = 0; attempts < 100; attempts++) {
    const [lease] = await store.db
      .select()
      .from(s.notificationOutbox)
      .where(eq(s.notificationOutbox.id, row.id));
    if (lease.attempts === 2) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  release();
  await Promise.all([old, recovered]);
  const [saved] = await store.db
    .select()
    .from(s.notificationOutbox)
    .where(eq(s.notificationOutbox.id, row.id));
  expect(saved).toMatchObject({
    status: "skipped",
    attempts: 2,
    claimToken: null,
  });
});
it("stops at eight attempts and closes a crashed final lease", async () => {
  await queue();
  for (let attempt = 1; attempt <= 8; attempt++)
    await deliverOutbox(
      store,
      async () => {
        throw new Error("secret must never persist");
      },
      new Date(Date.now() + attempt * 7200000),
    );
  const [row] = await store.db.select().from(s.notificationOutbox);
  expect(row).toMatchObject({ status: "failed", attempts: 8 });
  expect(row.lastError).not.toContain("secret");
  expect(await deliverOutbox(store, async () => "sent", new Date(Date.now() + 86400000))).toBe(0);
  await store.db
    .update(s.notificationOutbox)
    .set({ status: "sending", availableAt: new Date(0) })
    .where(eq(s.notificationOutbox.id, row.id));
  await deliverOutbox(store, async () => "sent");
  expect((await store.db.select().from(s.notificationOutbox))[0].status).toBe("failed");
});
it("masks settings and audits changes without webhook credentials, rejects unauthorized changes and skips disabled channels", async () => {
  await configure("slack");
  const view = await readNotificationSettings(store.db, actor);
  expect(view.settings[0]).toMatchObject({
    webhookSuffix: "cret",
    enabled: true,
  });
  expect(JSON.stringify(view)).not.toContain("syntheticSecret");
  const events = await store.db
    .select()
    .from(s.events)
    .where(eq(s.events.kind, "notification_settings_changed"));
  expect(JSON.stringify(events)).not.toContain("syntheticSecret");
  await expect(readNotificationSettings(store.db, scientist)).rejects.toThrow();
  await expect(
    saveNotificationSettings(
      store.db,
      scientist,
      { channel: "slack", enabled: false, events: [] },
      env,
    ),
  ).rejects.toThrow();
  await queueNotificationTest(store.db, actor, "slack");
  await expect(queueNotificationTest(store.db, actor, "slack")).rejects.toThrow("30 seconds");
  await saveNotificationSettings(
    store.db,
    actor,
    { channel: "slack", enabled: false, events: [], clearWebhook: true },
    env,
  );
  await deliverOutbox(store, delivery(), new Date(Date.now() + 1000));
  expect((await store.db.select().from(s.notificationOutbox))[0].status).toBe("skipped");
  expect(received).toHaveLength(0);
  expect((await readNotificationSettings(store.db, actor)).settings[0].webhookSuffix).toBeNull();
});
it("routes email to verified admins for creation and to the matching requester account for updates, respecting preferences at enqueue and send", async () => {
  await configure("email");
  const id = await request();
  let rows = await store.db.select().from(s.notificationOutbox);
  expect(rows).toHaveLength(1);
  expect(rows[0].recipientUserId).toBe(actor.id);
  await executeRequest(store.db, actor, {
    action: "decideRequest",
    id,
    decision: "approved",
  });
  rows = await store.db.select().from(s.notificationOutbox);
  expect(rows.find((row) => row.message.event === "request_approved")?.recipientUserId).toBe(
    scientist.id,
  );
  await saveEmailPreference(store.db, scientist, false);
  await executeRequest(store.db, actor, {
    action: "decideRequest",
    id,
    decision: "cancelled",
  });
  expect(await store.db.select().from(s.notificationOutbox)).toHaveLength(2);
  const approved = rows.find((row) => row.message.event === "request_approved");
  if (!approved) throw new Error("Missing approval notification");
  expect(await delivery()(approved)).toBe("skipped");
  await saveEmailPreference(store.db, scientist, true);
  await store.db.update(s.user).set({ banned: true }).where(eq(s.user.id, scientist.id));
  expect(await delivery()(approved)).toBe("skipped");
  await store.db.update(s.user).set({ banned: false }).where(eq(s.user.id, scientist.id));
});

it("rechecks provider admission before sending new-request alerts", async () => {
  await configure("email");
  await request();
  const [row] = await store.db.select().from(s.notificationOutbox);
  const preview = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    expect(await delivery()(row)).toBe("sent");
    expect(
      preview.mock.calls.filter(([message]) => message === "[notifications] local email preview"),
    ).toHaveLength(1);
    await store.db.update(s.user).set({ accessStatus: "revoked" }).where(eq(s.user.id, actor.id));
    expect(await delivery()(row)).toBe("skipped");
    await store.db.update(s.user).set({ accessStatus: "approved" }).where(eq(s.user.id, actor.id));
    const openjiiEnv = {
      ...env,
      AUTH_PROVIDERS: "openjii",
      OPENJII_AUTH_URL: "https://api.example.invalid/api/v1/auth",
      OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_token",
      OPENJII_LOGIN_URL: "https://app.example.invalid/login",
    };
    expect(await configuredDelivery(store.db, openjiiEnv)(row)).toBe("skipped");
    await store.db.insert(s.account).values({
      id: "extra-account",
      userId: actor.id,
      providerId: "unknown",
      accountId: "extra",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(await delivery()(row)).toBe("skipped");
    await store.db.delete(s.account).where(eq(s.account.id, "extra-account"));
    await store.db
      .update(s.account)
      .set({ providerId: "openjii" })
      .where(eq(s.account.id, "notification-admin-account"));
    await store.db
      .update(s.user)
      .set({ admittedOrgId: "institute" })
      .where(eq(s.user.id, actor.id));

    expect(
      await configuredDelivery(store.db, {
        ...openjiiEnv,
        OPENJII_REQUIRED_ORG_ID: "institute",
      })(row),
    ).toBe("sent");
    expect(preview).toHaveBeenCalledTimes(2);
  } finally {
    preview.mockRestore();
    await store.db.delete(s.account).where(eq(s.account.id, "extra-account"));
    await store.db
      .update(s.account)
      .set({ providerId: "github" })
      .where(eq(s.account.id, "notification-admin-account"));
  }
});

it("starts each row's retry backoff when its delivery completes", async () => {
  const first = await queue();
  const second = await queue();
  const claimedAt = new Date();
  let completedAt = claimedAt;
  await deliverOutbox(
    store,
    async () => {
      completedAt = new Date(completedAt.getTime() + 20000);
      throw new Error("Simulated slow provider failure");
    },
    claimedAt,
    5,
    () => completedAt,
  );
  const rows = await store.db.select().from(s.notificationOutbox);
  expect(rows.find((row) => row.id === first.id)?.availableAt.getTime()).toBe(
    claimedAt.getTime() + 50000,
  );
  expect(rows.find((row) => row.id === second.id)?.availableAt.getTime()).toBe(
    claimedAt.getTime() + 70000,
  );
  expect(
    await deliverOutbox(store, async () => "sent", new Date(claimedAt.getTime() + 49999)),
  ).toBe(0);
});

it("prunes old delivered, failed and skipped rows while preserving queued, leased and recent rows", async () => {
  const now = new Date();
  const old = new Date(now.getTime() - 91 * 86400000);
  const boundary = new Date(now.getTime() - 90 * 86400000);
  const retained = await queue();
  await store.db
    .update(s.notificationOutbox)
    .set({ createdAt: old })
    .where(eq(s.notificationOutbox.id, retained.id));
  const rows = await store.db
    .insert(s.notificationOutbox)
    .values([
      ...(["sent", "failed", "skipped"] as const).map((status) => ({
        channel: "slack" as const,
        message: retained.message,
        status,
        createdAt: old,
        finishedAt: old,
      })),
      {
        channel: "slack",
        message: retained.message,
        status: "sent",
        finishedAt: now,
      },
      {
        channel: "slack",
        message: retained.message,
        status: "sent",
        finishedAt: boundary,
      },
      {
        channel: "slack",
        message: retained.message,
        status: "sending",
        createdAt: old,
      },
    ])
    .returning();
  expect(await pruneNotifications(store.db, 90, now)).toBe(3);
  const remaining = await store.db.select().from(s.notificationOutbox);
  expect(new Set(remaining.map((row) => row.id))).toEqual(
    new Set([retained.id, ...rows.slice(3).map((row) => row.id)]),
  );
});
it("replaces a webhook for already queued messages without retaining the old URL", async () => {
  await configure("slack");
  const queued = await queue();
  const replacement = "https://hooks.slack.com/services/T123/B456/replacementToken";
  await saveNotificationSettings(
    store.db,
    actor,
    {
      channel: "slack",
      enabled: true,
      events: notificationEvents,
      webhook: replacement,
    },
    env,
  );
  const destinations: string[] = [];
  const send = configuredDelivery(store.db, env, async (url, init) => {
    destinations.push(url);
    return fetch(`${endpoint}/slack`, init);
  });
  await deliverOutbox(store, send);
  expect(destinations).toEqual([replacement]);
  const [setting] = await store.db.select().from(s.notificationSettings);
  expect(setting.webhookSuffix).toBe("oken");
  expect(JSON.stringify(setting)).not.toContain("syntheticSecret");
  expect(JSON.stringify(queued)).not.toContain("syntheticSecret");
});

it("retains old queued deliveries while paused and drains them on resume", async () => {
  await configure("slack");
  const row = await queue();
  await store.db
    .update(s.notificationOutbox)
    .set({ createdAt: new Date(0) })
    .where(eq(s.notificationOutbox.id, row.id));
  const paused = startNotificationWorker(store, {
    ...env,
    NOTIFICATIONS_DELIVERY: "disabled",
  });
  await paused();
  expect((await store.db.select().from(s.notificationOutbox))[0]).toMatchObject({
    id: row.id,
    status: "pending",
    attempts: 0,
  });
  expect(received).toHaveLength(0);
  const preview = vi.spyOn(console, "info").mockImplementation(() => {});
  // A console email uses the real worker and its ordinary lease/delivery pipeline.
  await store.db
    .update(s.notificationOutbox)
    .set({ channel: "email", recipientUserId: actor.id })
    .where(eq(s.notificationOutbox.id, row.id));
  await configure("email");
  try {
    const resumed = startNotificationWorker(store, env);
    await resumed();
    expect((await store.db.select().from(s.notificationOutbox))[0]).toMatchObject({
      id: row.id,
      status: "sent",
      attempts: 1,
    });
    expect(
      preview.mock.calls.filter(([message]) => message === "[notifications] local email preview"),
    ).toHaveLength(1);
  } finally {
    preview.mockRestore();
  }
});

it("records a lifecycle test outcome per configured channel without creating a request", async () => {
  const before = await store.db.select().from(s.requests);
  const auditBefore = await store.db
    .select()
    .from(s.events)
    .where(eq(s.events.kind, "notification_test_queued"));
  for (const channel of ["slack", "discord", "email"] as const) await configure(channel);
  await expect(queueNotificationTest(store.db, scientist, "email")).rejects.toThrow();
  const queued = [];
  for (const channel of ["slack", "discord", "email"] as const) {
    queued.push(await queueNotificationTest(store.db, actor, channel));
    await expect(queueNotificationTest(store.db, actor, channel)).rejects.toThrow("30 seconds");
  }
  const rows = await store.db.select().from(s.notificationOutbox);
  expect(rows).toHaveLength(3);
  for (const row of rows) {
    expect(row.message).toMatchObject({
      event: "test",
      requestId: null,
      items: "1 × Example instrument (synthetic)",
    });
    if (!("startsAt" in row.message)) throw new Error("Expected lifecycle sample");
    expect(new Date(row.message.endsAt).getTime() - new Date(row.message.startsAt).getTime()).toBe(
      86400000,
    );
    expect(row.recipientUserId).toBe(row.channel === "email" ? actor.id : null);
  }
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    await deliverOutbox(store, delivery(), new Date(Date.now() + 1000));
  } finally {
    log.mockRestore();
  }
  const view = await readNotificationSettings(store.db, actor);
  for (const { id } of queued)
    expect(view.recent.find((row) => row.id === id)).toMatchObject({
      event: "test",
      status: "sent",
      attempts: 1,
      finishedAt: expect.any(Date),
    });
  expect(received).toHaveLength(2);
  expect(JSON.stringify(received)).toContain("[Test] New equipment request");
  expect(await store.db.select().from(s.requests)).toHaveLength(before.length);
  const audit = await store.db
    .select()
    .from(s.events)
    .where(eq(s.events.kind, "notification_test_queued"));
  expect(audit).toHaveLength(auditBefore.length + 3);
});

it("checks recipient admission by enabled provider without OAuth credentials", async () => {
  expect(await hasCurrentAdmission(store.db, hostedJobFixture, scientist)).toBe(true);
  expect(
    await hasCurrentAdmission(
      store.db,
      {
        ...hostedJobFixture,
        AUTH_PROVIDERS: "openjii",
      },
      scientist,
    ),
  ).toBe(false);
});
