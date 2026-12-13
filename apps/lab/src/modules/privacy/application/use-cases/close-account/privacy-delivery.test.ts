import { drizzle } from "drizzle-orm/postgres-js";
import { expect, it, vi } from "vitest";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { deliverOutbox } from "../../../../notifications/application/use-cases/deliver-outbox/deliver-outbox.server.ts";
import { configuredDelivery } from "../../../../notifications/infrastructure/adapters/notification-delivery.server.ts";
import { encryptWebhook } from "../../../../notifications/infrastructure/adapters/webhook-secrets.server.ts";
import { runApprovedErasure } from "../../services/privacy-owner.server.ts";
import { closeAccount } from "./close-account.server.ts";

it("cancels a resumed notification preparation after its lock connection dies and erasure commits", async () => {
  const store = await testDatabase(5, true);
  let resume = () => {};
  try {
    const owner = drizzle(store.inspect, { schema: s });
    await store.db.insert(s.user).values([
      {
        id: "target",
        name: "Delivery fixture",
        email: "delivery@example.invalid",
      },
      {
        id: "admin",
        name: "Admin",
        email: "admin@example.invalid",
        role: "admin",
        accessStatus: "approved",
      },
    ]);
    const [erasure] = await store.db
      .insert(s.privacyRequests)
      .values({
        userId: "target",
        kind: "erasure",
        status: "approved",
        decidedBy: "admin",
        decisionReason: "Fixture inventory review complete",
      })
      .returning();
    const [event] = await store.db
      .insert(s.events)
      .values({
        actor: "target",
        kind: "request_created",
        payload: { userId: "target" },
      })
      .returning();
    const env = {
      NOTIFICATIONS_ENCRYPTION_KEY: "ab".repeat(32),
      BETTER_AUTH_URL: "http://localhost:3125",
    };
    await store.db.insert(s.notificationSettings).values({
      channel: "slack",
      enabled: true,
      events: ["request_created"],
      encryptedWebhook: encryptWebhook(
        "slack",
        "https://hooks.slack.com/services/fixture/test/only",
        env,
      ),
    });
    await store.db.insert(s.notificationOutbox).values({
      eventId: event.id,
      channel: "slack",
      availableAt: new Date(0),
      message: {
        event: "request_created",
        requestId: erasure.id,
        items: "Delivery fixture personal snapshot",
        startsAt: "2026-10-30",
        endsAt: "2026-11-01",
      },
    });
    let entered = () => {};
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let queryFinished = () => {};
    const finished = new Promise<void>((resolve) => {
      queryFinished = resolve;
    });
    let paused = false;
    // Use the real database; delay only the first preparation query.
    const pauseReader = (reader: Pick<Database, "select">) =>
      new Proxy(reader, {
        get(target, key, receiver) {
          if (key !== "select") return Reflect.get(target, key, receiver);
          return (...args: unknown[]) => {
            const query = Reflect.apply(target.select, target, args);
            const originalFrom = query.from.bind(query);
            query.from = (...fromArgs: unknown[]) => {
              const selected = Reflect.apply(originalFrom, query, fromArgs);
              if (
                !selected ||
                typeof selected !== "object" ||
                !("where" in selected) ||
                typeof selected.where !== "function"
              )
                throw new Error("Expected a select builder");
              const originalWhere = selected.where.bind(selected);
              selected.where = (...whereArgs: unknown[]) => {
                const ready = Reflect.apply(originalWhere, selected, whereArgs);
                if (paused) return ready;
                paused = true;
                return (async () => {
                  const result = await ready;
                  entered();
                  await gate;
                  queryFinished();
                  return result;
                })();
              };
              return selected;
            };
            return query;
          };
        },
      });
    const sent: unknown[] = [];
    const deliver = configuredDelivery(store.db, env, async (_url, init) => {
      sent.push(init.body);
      return new Response("ok");
    });
    let signal: AbortSignal | undefined;
    const sending = deliverOutbox(store, (row, cancellation, reader) => {
      signal = cancellation;
      if (!reader) throw new Error("Missing owned delivery reader");
      return deliver(row, cancellation, pauseReader(reader));
    }).catch((error: unknown) => error);
    await started;
    const terminated =
      await store.admin`select pg_terminate_backend(pid) from pg_stat_activity where datname=${store.name} and usename='equipment_runtime' and state='idle in transaction' and query like '%notification_settings%'`;
    expect(terminated).toHaveLength(1);
    await expect(sending).resolves.toMatchObject({ code: "CONNECTION_CLOSED" });
    expect(signal?.aborted).toBe(true);
    await runApprovedErasure(owner, erasure.id, "admin", true);
    resume();
    await finished;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(sent).toHaveLength(0);
  } finally {
    resume();
    await store.dispose();
  }
});

it("finishes delivery and closure with the main pool occupied by the waiting closure", async () => {
  const store = await testDatabase(1, true);
  let resume = () => {};
  try {
    await store.db.insert(s.user).values({
      id: "closing",
      name: "Closing",
      email: "closing@example.invalid",
    });
    const env = {
      NOTIFICATIONS_ENCRYPTION_KEY: "ab".repeat(32),
      BETTER_AUTH_URL: "http://localhost:3125",
    };
    await store.db.insert(s.notificationSettings).values({
      channel: "slack",
      enabled: true,
      events: ["request_created"],
      encryptedWebhook: encryptWebhook(
        "slack",
        "https://hooks.slack.com/services/fixture/test/only",
        env,
      ),
    });
    await store.db.insert(s.notificationOutbox).values({
      channel: "slack",
      availableAt: new Date(0),
      message: {
        event: "test",
        requestId: null,
        items: "Fixture",
        startsAt: "",
        endsAt: "",
      },
    });
    let entered = () => {};
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let sends = 0;
    const deliver = configuredDelivery(store.db, env, async () => {
      sends++;
      return new Response("ok");
    });
    const sending = deliverOutbox(store, async (row, signal, reader) => {
      entered();
      await gate;
      return deliver(row, signal, reader);
    });
    await started;
    const closing = domainTransaction(store.db, (tx) => closeAccount(tx, "closing"));
    // The only main-pool connection holds the domain lock and waits for the
    // delivery lock. Preparation must use the already-owned connection.
    await vi.waitFor(async () => {
      const waiting =
        await store.admin`select pid from pg_stat_activity where datname=${store.name} and usename='equipment_runtime' and wait_event_type='Lock' and query like '%742015%'`;
      expect(waiting).toHaveLength(1);
    });
    resume();
    await Promise.all([sending, closing]);
    expect(sends).toBe(1);
    expect(await store.db.select().from(s.accountClosures)).toHaveLength(1);
  } finally {
    resume();
    await store.dispose();
  }
});
