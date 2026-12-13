import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { adaptFleetTables } from "../../../infrastructure/adapters/fleet-tables.server.ts";
import { applyTelemetry } from "./reconcile-telemetry.server.ts";

const now = new Date("2026-10-26T23:00:00.000Z");
const first = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
function contract() {
  return JSON.parse(readFileSync("src/testing/fixtures/telemetry/fleet.json", "utf8"));
}
const read = (data: ReturnType<typeof contract>) =>
  adaptFleetTables(data.devices, data.device_status, data.refresh_status, 90, "prod", now);

it("passes through optional observation and scoped latest experiment IDs, treating malformed IDs as null", () => {
  const data = contract();
  const device = data.devices[0];
  device.observations[0].experiment_id = first;
  for (const fact of device.scope_facts) {
    fact.last_catalog = "open_jii_prod";
    fact.last_experiment_id = second;
  }
  expect(read(data).observations[0]).toMatchObject({
    experimentId: first,
    lastExperimentId: second,
  });
  device.observations[0].experiment_id = { unsafe: "body" };
  for (const fact of device.scope_facts) fact.last_experiment_id = "not-an-id";
  expect(read(data).observations[0]).toMatchObject({
    experimentId: null,
    lastExperimentId: null,
  });
  delete device.observations[0].experiment_id;
  for (const fact of device.scope_facts) delete fact.last_experiment_id;
  expect(read(data).observations[0]).not.toHaveProperty("experimentId");
});

it.each(["mixed", "stale", "invalid"])(
  "keeps the existing %s rejection with optional provenance present",
  (problem) => {
    const data = contract();
    data.devices[0].observations[0].experiment_id = first;
    if (problem === "mixed") data.devices[0].refresh_id = "different";
    if (problem === "stale") {
      data.refresh_status[0].refreshed_at = "2026-10-26T00:00:00.000Z";
      data.refresh_status[0].source_watermark = null;
    }
    if (problem === "invalid") data.devices[0].canonical_id = "invalid";
    expect(() => read(data)).toThrow(`Fleet source ${problem}`);
  },
);

it("does not assign a scoped latest experiment to older observations or another catalog", () => {
  const data = contract();
  const device = data.devices[0];
  for (const fact of device.scope_facts) {
    fact.last_catalog = "open_jii_dev";
    fact.last_experiment_id = first;
  }
  expect(read(data).observations[0]).not.toHaveProperty("lastExperimentId");
  for (const fact of device.scope_facts) {
    fact.last_catalog = "open_jii_prod";
    fact.last_observed_at = "2026-10-26T11:00:00.000Z";
  }
  expect(read(data).observations[0]).not.toHaveProperty("lastExperimentId");
});

let store: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => {
  store = await testDatabase(5, true);
});
afterAll(async () => {
  await store?.dispose();
});

it("persists latest known discovery experiments by catalog, retains nulls and detects ties without affecting discovery time", async () => {
  const data = contract();
  const device = data.devices[0];
  device.observations[0].experiment_id = first;
  const original = read(data).observations[0];
  const apply = (values: Record<string, unknown> = {}) =>
    applyTelemetry(store.db, {
      observations: [{ ...original, ...values }],
      daily: [],
    });
  const candidate = async () =>
    (
      await store.db
        .select()
        .from(s.unregisteredDevices)
        .where(eq(s.unregisteredDevices.canonicalId, original.canonicalId))
    )[0];
  await apply();
  const known = (await candidate()).experimentProvenance;
  expect(known).toMatchObject({
    open_jii_prod: { experimentIds: [first], observedAt: original.observedAt },
  });
  await apply({ observedAt: "2026-10-26T11:00:00.000Z", experimentId: null });
  expect((await candidate()).experimentProvenance).toEqual(known);
  await apply({ observedAt: "2026-10-26T09:00:00.000Z", experimentId: second });
  expect((await candidate()).experimentProvenance).toEqual(known);
  await apply({ observedAt: "2026-10-26T12:00:00.000Z", experimentId: second });
  await apply({ observedAt: "2026-10-26T12:00:00.000Z", experimentId: first });
  expect((await candidate()).experimentProvenance?.open_jii_prod?.experimentIds).toEqual([
    first,
    second,
  ]);
  await apply({
    catalog: "open_jii_dev",
    observedAt: "2026-10-26T13:00:00.000Z",
    experimentId: first,
  });
  expect((await candidate()).experimentProvenance).toHaveProperty("open_jii_dev.experimentIds", [
    first,
  ]);
  expect((await candidate()).lastSeenAt.toISOString()).toBe("2026-10-26T13:00:00.000Z");
});
