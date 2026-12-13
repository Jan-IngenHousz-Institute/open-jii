import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { listLotEventRecords } from "../use-cases/list-lot-event-records/list-lot-event-records.server.ts";
import { seedAuthorization } from "./seed-authorization.server.ts";
import { runSeedCommand } from "./seed-command.server.ts";
import { seedWrite } from "./seed-store.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
let lotId: string;
beforeAll(async () => {
  store = await testDatabase(4, true);
  const actorId = "stock-command-member";
  await store.db.insert(s.user).values({
    id: actorId,
    name: "Member",
    email: "commands@example.test",
    accessStatus: "approved",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  authorize = seedAuthorization(
    store.db,
    async () => ({ id: actorId, accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: collection.organizationId,
        userIds: [actorId],
      }),
    }),
  );
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId,
      code: "COMMAND-LOT",
    })
    .returning();
  lotId = lot.id;
});
afterAll(async () => {
  await store?.dispose();
});

it("replays the original full result without effects and refuses a changed command", async () => {
  const requestId = randomUUID();
  const execute = (payload: s.JsonObject, kind = "test_command") =>
    seedWrite(store.db, authorize, (tx, scope) =>
      runSeedCommand(tx, scope, { requestId, kind, payload }, async () => {
        const eventId = randomUUID();
        return {
          result: { eventId },
          apply: async () => {
            await tx
              .insert(s.seedEvents)
              .values({ ...scope, id: eventId, lotId, kind: "command_test" });
          },
        };
      }),
    );
  const result = await execute({
    packet: { amount: "1", unit: "grams" },
    lotId,
  });
  expect(await execute({ lotId, packet: { unit: "grams", amount: "1" } })).toEqual(result);
  expect(await listLotEventRecords(store.db, authorize, lotId)).toHaveLength(1);
  await expect(execute({ lotId, amount: "2" })).rejects.toThrow("already used");
  await expect(
    execute({ packet: { amount: "1", unit: "grams" }, lotId }, "other_kind"),
  ).rejects.toThrow("already used");
});

it("rolls a failed effect and its receipt back so the same id can be retried", async () => {
  const requestId = randomUUID();
  const firstId = randomUUID();
  await expect(
    seedWrite(store.db, authorize, (tx, scope) =>
      runSeedCommand(tx, scope, { requestId, kind: "rollback_test", payload: {} }, async () => ({
        result: { eventId: firstId },
        apply: async () => {
          await tx
            .insert(s.seedEvents)
            .values({ ...scope, id: firstId, lotId, kind: "rollback_test" });
          throw new Error("effect failed");
        },
      })),
    ),
  ).rejects.toThrow("Seed operation failed");
  const nextId = randomUUID();
  const result = await seedWrite(store.db, authorize, (tx, scope) =>
    runSeedCommand(tx, scope, { requestId, kind: "rollback_test", payload: {} }, async () => ({
      result: { eventId: nextId },
      apply: async () => {
        await tx
          .insert(s.seedEvents)
          .values({ ...scope, id: nextId, lotId, kind: "rollback_test" });
      },
    })),
  );
  expect(result).toEqual({ eventId: nextId });
  expect(
    (await listLotEventRecords(store.db, authorize, lotId)).some((event) => event.id === firstId),
  ).toBe(false);
});

it("requires seedWrite and refuses nested command receipts", async () => {
  const requestId = randomUUID();
  const scope = await authorize.read();
  await expect(
    store.db.transaction((tx) =>
      runSeedCommand(tx, scope, { requestId, kind: "unlocked", payload: {} }, async () => ({
        result: {},
        apply: async () => {},
      })),
    ),
  ).rejects.toThrow("require seedWrite");
  await expect(
    seedWrite(store.db, authorize, (tx, scoped) =>
      runSeedCommand(tx, scoped, { requestId, kind: "outer", payload: {} }, async () => ({
        result: {},
        apply: async () => {
          try {
            await runSeedCommand(
              tx,
              scoped,
              { requestId: randomUUID(), kind: "child", payload: {} },
              async () => ({ result: {}, apply: async () => {} }),
            );
          } catch {
            /* Outer still fails. */
          }
        },
      })),
    ),
  ).rejects.toThrow("Seed command failed");
});

it("reports a raw database failure swallowed inside apply instead of returning success", async () => {
  const requestId = randomUUID();
  const eventId = randomUUID();
  await expect(
    seedWrite(store.db, authorize, (tx, scope) =>
      runSeedCommand(
        tx,
        scope,
        { requestId, kind: "caught_raw_database", payload: {} },
        async () => ({
          result: { eventId },
          apply: async () => {
            await tx
              .insert(s.seedEvents)
              .values({ ...scope, id: eventId, lotId, kind: "raw_error_test" });
            try {
              await tx
                .insert(s.seedEvents)
                .values({ ...scope, id: eventId, lotId, kind: "duplicate" });
            } catch {
              /* The final transaction check must still refuse success. */
            }
          },
        }),
      ),
    ),
  ).rejects.toThrow("Seed operation failed");
  expect(
    (await listLotEventRecords(store.db, authorize, lotId)).some((event) => event.id === eventId),
  ).toBe(false);
});
