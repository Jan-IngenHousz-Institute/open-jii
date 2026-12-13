import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../src/db/schema.ts";
import { executeWorkflow } from "../src/modules/equipment/application/services/register-workflow.server.ts";
import { bootstrapTypes } from "../src/modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { testDatabase } from "../src/testing/database.ts";
import {
  acceptRestoredData,
  RestoreAcceptanceFailure,
  restoreFailureMarker,
} from "./restore-acceptance.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => {
  store = await testDatabase();
  await bootstrapTypes(store.db);
});
afterAll(async () => store?.dispose());

it("refuses an empty restored register with a fixed reason and no fixture writes", async () => {
  const before = await store.db.select().from(s.events);
  await expect(acceptRestoredData(store.db, store.client, "123-1")).rejects.toThrow(
    "restored register has no assets at the restore point; import inventory before measuring recovery",
  );
  expect(await store.db.select().from(s.assets)).toEqual([]);
  expect(await store.db.select().from(s.events)).toEqual(before);
});

it("uses the existing domain service for one system actor note without an account or session", async () => {
  await executeWorkflow(
    store.db,
    { id: "system:fixture", role: "user" },
    {
      action: "register",
      assets: [{ typeKey: "ambyte", serialNumber: "20:6E:F1:01:02:03" }],
    },
  );
  await acceptRestoredData(store.db, store.client, "124-1");
  const notes = await store.db
    .select()
    .from(s.events)
    .where(eq(s.events.actor, "system:restore-drill:124-1"));
  expect(notes).toHaveLength(1);
  expect(notes[0].kind).toBe("note");
  expect(await store.db.select().from(s.user)).toEqual([]);
  expect(await store.db.select().from(s.account)).toEqual([]);
  expect(await store.db.select().from(s.session)).toEqual([]);
});

it("reports only a fixed stage marker, never arbitrary exception data", () => {
  expect(restoreFailureMarker(new Error("synthetic-secret"))).toBe(
    "RESTORE_DRILL failure unexpected",
  );
  expect(restoreFailureMarker(new RestoreAcceptanceFailure("empty-register"))).toBe(
    "RESTORE_DRILL failure empty-register",
  );
});
