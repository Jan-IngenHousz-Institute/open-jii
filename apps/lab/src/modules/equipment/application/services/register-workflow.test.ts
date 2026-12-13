import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { bootstrapTypes } from "../use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { readRegister } from "../use-cases/read-register/read-register.server.ts";
import { readTimeline } from "../use-cases/read-unit-timeline/read-unit-timeline.server.ts";
import { executeWorkflow } from "./register-workflow.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const actor = { id: "test-operator", role: "user" };
const admin = { id: "test-admin", role: "admin" };
let personId: string;
let instituteId: string;
let fieldId: string;
let serial = 1000;
const nextSerial = () =>
  `20:6E:F1:00:${Math.floor(++serial / 256)
    .toString(16)
    .padStart(2, "0")}:${(serial % 256).toString(16).padStart(2, "0")}`.toUpperCase();
const future = () => new Date(Date.now() + 7 * 86400000).toISOString();
const run = (input: Parameters<typeof executeWorkflow>[2], who = actor) =>
  executeWorkflow(store.db, who, input);
async function unit() {
  return (
    await run({
      action: "register",
      assets: [
        {
          typeKey: "ambyte",
          serialNumber: nextSerial(),
          homeLocationId: instituteId,
        },
      ],
    })
  ).tags[0];
}
async function asset(tag: string) {
  const [row] = await store.db.select().from(s.assets).where(eq(s.assets.assetTag, tag));
  return row;
}
async function kit() {
  return (
    await run({
      action: "registerKit",
      ambyte: { serialNumber: nextSerial(), homeLocationId: instituteId },
      ambitSerials: [nextSerial(), nextSerial(), nextSerial(), nextSerial()],
    })
  ).tags;
}
beforeAll(async () => {
  store = await testDatabase(5, true);
  await bootstrapTypes(store.db);
  await store.db.insert(s.user).values([
    {
      id: actor.id,
      name: "Operator",
      email: "operator@example.invalid",
      role: "user",
    },
    {
      id: admin.id,
      name: "Administrator",
      email: "admin@example.invalid",
      role: "admin",
    },
  ]);
  const [person] = await store.db.insert(s.people).values({ name: "Field scientist" }).returning();
  personId = person.id;
  const [institute, field] = await store.db
    .insert(s.locations)
    .values([
      { name: "Lab", address: "Institute", kind: "institute" },
      { name: "Field", address: "Field station", kind: "field_site" },
    ])
    .returning();
  instituteId = institute.id;
  fieldId = field.id;
});
afterAll(async () => {
  await store?.dispose();
});
it("registers a canonical single unit and permanently increasing tags with audit identity", async () => {
  const tag = await unit();
  const row = await asset(tag);
  expect(row.serialNumber).toMatch(/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/);
  const events = await readTimeline(store.db, tag);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ kind: "registered", actor: actor.id });
  await run({ action: "retire", tag, reason: "End of life" }, admin);
  const second = await unit();
  expect(second > tag).toBe(true);
});
it("rolls back the full registration batch and tag counter if a canonical identity collides", async () => {
  const tag = await unit();
  const original = await asset(tag);
  const [before] = await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.key, "ambyte"));
  const fresh = nextSerial();
  await expect(
    run({
      action: "register",
      assets: [
        { typeKey: "ambyte", serialNumber: fresh },
        {
          typeKey: "ambyte",
          serialNumber: original.serialNumber.toLowerCase(),
        },
      ],
    }),
  ).rejects.toThrow();
  const [after] = await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.key, "ambyte"));
  expect(after.nextTag).toBe(before.nextTag);
  expect(
    await store.db.select().from(s.assets).where(eq(s.assets.serialNumber, fresh)),
  ).toHaveLength(0);
});
it("registers kits and cascades checkout with explicit exclusions and default return", async () => {
  const tags = await kit();
  const [root, excluded] = tags;
  await run({
    action: "allocate",
    tags: [root],
    personId,
    locationId: fieldId,
    expectedEndAt: future(),
    excludeTags: [excluded],
  });
  for (const tag of tags)
    expect((await asset(tag)).status).toBe(tag === excluded ? "available" : "deployed");
  const active = await store.db
    .select()
    .from(s.allocations)
    .where(
      and(eq(s.allocations.assetId, (await asset(root)).id), eq(s.allocations.status, "active")),
    );
  expect(active).toHaveLength(1);
  await run({ action: "return", tags: [root] });
  for (const tag of tags) expect((await asset(tag)).status).toBe("available");
  for (const tag of tags.filter((tag) => tag !== excluded))
    expect((await readTimeline(store.db, tag)).map((event) => event.kind)).toContain("returned");
  expect((await readTimeline(store.db, excluded)).map((event) => event.kind)).not.toContain(
    "returned",
  );
});
it("explicitly selecting an inactive unit rejects return and rolls back already processed units", async () => {
  const [active, inactive] = [await unit(), await unit()];
  await run({
    action: "allocate",
    tags: [active],
    personId,
    locationId: instituteId,
  });
  const before = await readTimeline(store.db, active);
  await expect(
    run({ action: "return", tags: [active, inactive], includeChildren: false }),
  ).rejects.toThrow("no active allocation");
  expect((await asset(active)).status).toBe("allocated");
  expect(await readTimeline(store.db, active)).toHaveLength(before.length);
});
it("default kit return skips retired inactive children but explicit selection refuses them atomically", async () => {
  const [root, retired, ...others] = await kit();
  await run({ action: "retire", tag: retired, reason: "Terminal damage" }, admin);
  await run({
    action: "allocate",
    tags: [root],
    excludeTags: [retired, ...others],
    personId,
    locationId: instituteId,
  });
  const before = await readTimeline(store.db, root);
  await expect(run({ action: "return", tags: [root, retired] })).rejects.toThrow("retired");
  expect((await asset(root)).status).toBe("allocated");
  expect(await readTimeline(store.db, root)).toHaveLength(before.length);
  await run({ action: "return", tags: [root] });
  expect((await asset(root)).status).toBe("available");
  expect((await asset(retired)).status).toBe("retired");
  expect((await readTimeline(store.db, retired)).some((event) => event.kind === "returned")).toBe(
    false,
  );
});
it("moves custody, restores maintenance status and records condition faults on return", async () => {
  const tag = await unit();
  await run({
    action: "allocate",
    tags: [tag],
    personId,
    locationId: instituteId,
  });
  await run({
    action: "move",
    tags: [tag],
    locationId: fieldId,
    notes: "Field campaign",
  });
  expect((await asset(tag)).status).toBe("deployed");
  await run({ action: "maintenance", tag, mode: "in", reason: "Calibration" });
  expect((await asset(tag)).status).toBe("maintenance");
  await run({ action: "maintenance", tag, mode: "out", reason: "Calibrated" });
  expect((await asset(tag)).status).toBe("deployed");
  await run({
    action: "return",
    tags: [tag],
    condition: "maintenance",
    errorMessage: "Damaged cable",
    notes: "Inspected on return",
  });
  expect((await asset(tag)).status).toBe("maintenance");
  const row = (await readRegister(store.db)).assets.find((asset) => asset.assetTag === tag);
  expect(row?.openErrors[0]).toMatchObject({
    message: "Damaged cable",
    openedBy: actor.id,
    source: "manual",
  });
  expect((await readTimeline(store.db, tag)).map((event) => event.kind)).toEqual(
    expect.arrayContaining(["moved", "allocated", "returned", "error_opened", "status_changed"]),
  );
  await run({ action: "maintenance", tag, mode: "out", reason: "Repaired" });
  expect((await asset(tag)).status).toBe("available");
});
it("requires a resolution and records both manual error transitions", async () => {
  const tag = await unit();
  await run({
    action: "reportError",
    tag,
    code: "cable",
    message: "Cable damaged",
    severity: "fault",
  });
  const [error] = await store.db
    .select()
    .from(s.errors)
    .where(eq(s.errors.assetId, (await asset(tag)).id));
  await expect(
    run({ action: "resolveError", errorId: error.id, resolution: " " }),
  ).rejects.toThrow();
  await run({
    action: "resolveError",
    errorId: error.id,
    resolution: "Cable replaced",
  });
  const [resolved] = await store.db.select().from(s.errors).where(eq(s.errors.id, error.id));
  expect(resolved.resolvedBy).toBe(actor.id);
  expect(resolved.resolution).toBe("Cable replaced");
  expect((await readTimeline(store.db, tag)).map((event) => event.kind)).toEqual(
    expect.arrayContaining(["error_opened", "error_resolved"]),
  );
});
it("moves Ambits between kits without changing unrelated custody", async () => {
  const [first, child] = await kit();
  const second = await unit();
  await run({ action: "detach", tag: child });
  expect((await asset(child)).parentAssetId).toBeNull();
  await run({ action: "attach", tag: child, parentTag: second });
  expect((await asset(child)).parentAssetId).toBe((await asset(second)).id);
  await expect(run({ action: "attach", tag: second, parentTag: first })).rejects.toThrow(
    "Only Ambits and tracked accessories",
  );
  const events = await readTimeline(store.db, child);
  expect(events.filter((event) => event.kind === "attached")).toHaveLength(2);
  expect(events.some((event) => event.kind === "detached")).toBe(true);
});
it("preserves maintenance across lost/found and refuses retired workflow mutations", async () => {
  const tag = await unit();
  await run({ action: "maintenance", tag, mode: "in", reason: "Repair" });
  await run({ action: "lost", tag, reason: "Missing from repair bench" });
  expect((await asset(tag)).status).toBe("lost");
  await run({ action: "found", tag, reason: "Found in cabinet" });
  expect((await asset(tag)).status).toBe("maintenance");
  await run({ action: "retire", tag, reason: "Unrepairable" }, admin);
  expect((await asset(tag)).retiredAt).toBeInstanceOf(Date);
  await expect(run({ action: "found", tag, reason: "Try to restore" })).rejects.toThrow("retired");
  await expect(
    run({ action: "allocate", tags: [tag], personId, locationId: instituteId }),
  ).rejects.toThrow("retired");
});
it("requires admin and explicit Return before Retire without emitting refused events", async () => {
  const tag = await unit();
  await expect(run({ action: "retire", tag, reason: "Not authorized" })).rejects.toThrow("admin");
  await run({
    action: "allocate",
    tags: [tag],
    personId,
    locationId: instituteId,
  });
  const before = await readTimeline(store.db, tag);
  await expect(run({ action: "retire", tag, reason: "Still out" }, admin)).rejects.toThrow(
    "Return",
  );
  expect(await readTimeline(store.db, tag)).toHaveLength(before.length);
  expect((await asset(tag)).status).toBe("allocated");
});
it("has one winner for concurrent checkouts with one audit event", async () => {
  const tag = await unit();
  const results = await Promise.allSettled([
    run({ action: "allocate", tags: [tag], personId, locationId: instituteId }),
    run({ action: "allocate", tags: [tag], personId, locationId: fieldId }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(
    (await readTimeline(store.db, tag)).filter((event) => event.kind === "allocated"),
  ).toHaveLength(1);
});
it("admin reference writes are audited; new types support their own serial format", async () => {
  await expect(
    run({
      action: "createLocation",
      name: "Storage",
      address: "Shelf 2",
      kind: "storage",
    }),
  ).rejects.toThrow("admin");
  await run(
    {
      action: "createLocation",
      name: "Storage",
      address: "Shelf 2",
      kind: "storage",
    },
    admin,
  );
  await run({ action: "createPerson", name: "New colleague" }, admin);
  await run({ action: "createProject", name: "Canopy campaign", piPersonId: personId }, admin);
  await run(
    {
      action: "createType",
      key: "minipar",
      name: "miniPAR",
      labelPrefix: "PAR",
      fieldSchema: { gain: { type: "number" } },
    },
    admin,
  );
  const [tag] = (
    await run({
      action: "register",
      assets: [{ typeKey: "minipar", serialNumber: "MINI-123" }],
    })
  ).tags;
  expect((await asset(tag)).serialNumber).toBe("MINI-123");
  await run({ action: "note", tag, notes: "Verified calibration certificate" });
  expect((await readTimeline(store.db, tag))[0].kind).toBe("note");
  const global = await store.db.select().from(s.events);
  expect(global.map((event) => event.kind)).toEqual(
    expect.arrayContaining([
      "location_created",
      "person_created",
      "project_created",
      "type_created",
    ]),
  );
});
it("imports quoted single, kit and reversed calibration-rig CSV atomically and exports real custody", async () => {
  const { parseImport, exportCsv } =
    await import("../../infrastructure/adapters/unit-csv.server.ts");
  const places = (await readRegister(store.db)).locations;
  const singleSerial = nextSerial();
  const imported = await run({
    action: "register",
    assets: parseImport(
      `type,serial_number,notes\nambyte,${singleSerial},"First line, with comma"\n`,
      "single",
      places,
    ),
  });
  expect((await asset(imported.tags[0])).notes).toBe("First line, with comma");
  const parent = nextSerial();
  const firstChild = nextSerial();
  const secondChild = nextSerial();
  const kitRows = parseImport(
    `ambyte_serial,ambit_serials\n${parent},"${firstChild};${secondChild}"`,
    "kit",
    places,
  );
  const kitResult = await run({ action: "register", assets: kitRows });
  expect(kitResult.tags).toHaveLength(3);
  expect((await asset(kitResult.tags[1])).parentAssetId).toBe((await asset(kitResult.tags[0])).id);
  const rig = await run({
    action: "register",
    assets: parseImport("device_id\nbcf10b75dc3c", "calibration-rig", places),
  });
  expect((await asset(rig.tags[0])).serialNumber).toBe("3C:DC:75:0B:F1:BC");
  const before = (await readRegister(store.db)).assets.length;
  const duplicateBatch = parseImport(
    `type,serial_number\nambyte,${nextSerial()}\nambyte,${singleSerial}`,
    "single",
    places,
  );
  await expect(run({ action: "register", assets: duplicateBatch })).rejects.toThrow();
  const snapshot = await readRegister(store.db);
  expect(snapshot.assets).toHaveLength(before);
  const csv = exportCsv(snapshot.assets.filter((unit) => unit.assetTag === imported.tags[0]));
  expect(csv).toContain(
    "asset_tag,type,serial_number,field_values,status,holder,project,location,expected_return,last_seen,firmware,attention",
  );
  expect(csv).toContain(singleSerial);
});
it("CSV refuses ambiguous location names and accepts exact UUID custody", async () => {
  const { parseImport } = await import("../../infrastructure/adapters/unit-csv.server.ts");
  const places = await store.db
    .insert(s.locations)
    .values([
      { name: "Duplicate storage", address: "Building A", kind: "storage" },
      { name: "Duplicate storage", address: "Building B", kind: "storage" },
    ])
    .returning();
  const header = "type,serial_number,home_location\n";
  expect(() =>
    parseImport(`${header}ambyte,${nextSerial()},Duplicate storage`, "single", places),
  ).toThrow("CSV row 2: home location name is ambiguous; use the location UUID");
  const rows = parseImport(`${header}ambyte,${nextSerial()},${places[1].id}`, "single", places);
  const registered = await run({ action: "register", assets: rows });
  expect((await asset(registered.tags[0])).homeLocationId).toBe(places[1].id);
});
