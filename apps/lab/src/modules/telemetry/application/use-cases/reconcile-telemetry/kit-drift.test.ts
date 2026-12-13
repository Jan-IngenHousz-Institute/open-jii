import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { executeWorkflow } from "../../../../equipment/application/services/register-workflow.server.ts";
import { bootstrapTypes } from "../../../../equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { readRegister } from "../../../../equipment/application/use-cases/read-register/read-register.server.ts";
import { applyTelemetry } from "./reconcile-telemetry.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const actor = { id: "kit-drift-test", role: "admin" };
const at = new Date(Date.UTC(2026, 10, 12, 9)).toISOString();
async function register(typeKey: string, serialNumber: string) {
  const result = await executeWorkflow(store.db, actor, {
    action: "register",
    assets: [{ typeKey, serialNumber }],
  });
  const [asset] = await store.db
    .select()
    .from(s.assets)
    .where(eq(s.assets.assetTag, result.tags[0]));
  return asset;
}
beforeAll(async () => {
  store = await testDatabase(5, true);
  await bootstrapTypes(store.db);
  await store.db.insert(s.user).values({
    id: actor.id,
    name: "Kit drift operator",
    email: "kit-drift@example.invalid",
    role: "admin",
  });
});
afterAll(async () => {
  await store?.dispose();
});

it("a registered kit whose Ambits match telemetry is not drift, even with tracked accessories", async () => {
  const gateway = await register("ambyte", "20:6E:F1:AA:00:01");
  const ambit = await register("ambit", "8C:BF:EA:AA:00:02");
  const router = await register("router_4g", "ROUTER-DRIFT-1");
  for (const child of [ambit, router])
    await executeWorkflow(store.db, actor, {
      action: "attach",
      tag: child.assetTag,
      parentTag: gateway.assetTag,
    });
  const stats = await applyTelemetry(store.db, {
    observations: [
      {
        kind: "ambyte",
        canonicalId: gateway.serialNumber,
        catalog: "open_jii_prod",
        observedAt: at,
        lastSeenAt: null,
        attachmentsObservedAt: at,
        attachedSensorIds: [ambit.serialNumber],
      },
    ],
    daily: [],
  });
  const attention = (await readRegister(store.db)).assets.find(
    (unit) => unit.id === gateway.id,
  )?.attention;
  expect(attention).not.toContain("Kit drift");
  expect(stats).toMatchObject({ matched: 1, kitDrift: 0 });
});

it("kitDrift is a register-wide snapshot that counts both sides of a mismatch", async () => {
  const gateway = await register("ambyte", "20:6E:F1:BB:00:01");
  const ambit = await register("ambit", "8C:BF:EA:BB:00:02");
  const first = await applyTelemetry(store.db, {
    observations: [
      {
        kind: "ambyte",
        canonicalId: gateway.serialNumber,
        catalog: "open_jii_prod",
        observedAt: at,
        lastSeenAt: null,
        attachmentsObservedAt: at,
        attachedSensorIds: [ambit.serialNumber],
      },
    ],
    daily: [],
  });
  expect(first).toMatchObject({ matched: 1, kitDrift: 2 });
  const empty = await applyTelemetry(store.db, { observations: [], daily: [] });
  expect(empty).toMatchObject({ matched: 0, kitDrift: 2 });
});
