import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { z } from "zod";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { executeWorkflow } from "../../application/services/register-workflow.server.ts";
import { readRegister } from "../../application/use-cases/read-register/read-register.server.ts";
import { readTimeline } from "../../application/use-cases/read-unit-timeline/read-unit-timeline.server.ts";
import { exportCsv, parseImport } from "../../infrastructure/adapters/unit-csv.server.ts";
import type { typeFieldSchema } from "./type-fields.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const member = { id: "fields-member", role: "user" };
const admin = { id: "fields-admin", role: "admin" };
const run = (input: Parameters<typeof executeWorkflow>[2], who = member) =>
  executeWorkflow(store.db, who, input);
const values = {
  gain: 2.5,
  label: "probe, north",
  verified: false,
  calibrated: "2026-10-01",
};
const asset = async (tag: string) =>
  (await store.db.select().from(s.assets).where(eq(s.assets.assetTag, tag)))[0];
beforeAll(async () => {
  store = await testDatabase();
  await store.db.insert(s.user).values(
    [member, admin].map((who) => ({
      ...who,
      email: `${who.id}@example.invalid`,
      name: who.id,
    })),
  );
  await run(
    {
      action: "createType",
      key: "fluorimeter",
      name: "Fluorimeter",
      labelPrefix: "FLR",
      fieldSchema: {
        gain: {
          type: "number",
          label: "Gain",
          required: true,
          min: 0,
          max: 10,
        },
        label: { type: "text", maxLength: 50 },
        verified: { type: "boolean", required: true },
        calibrated: { type: "date" },
      },
    },
    admin,
  );
});
afterAll(async () => {
  await store?.dispose();
});

it("persists typed values and roundtrips quoted JSON through export/import with audit", async () => {
  const result = await run({
    action: "register",
    assets: [{ typeKey: "fluorimeter", serialNumber: "FIELD-1", fieldValues: values }],
  });
  expect((await asset(result.tags[0])).fieldValues).toEqual(values);
  const register = await readRegister(store.db);
  const exported = exportCsv(register.assets.filter((row) => row.assetTag === result.tags[0]));
  const parsed = parseImport(exported, "single", []);
  expect(parsed[0].fieldValues).toEqual(values);
  const imported = await run({
    action: "register",
    assets: [{ ...parsed[0], serialNumber: "FIELD-CSV" }],
  });
  expect((await asset(imported.tags[0])).fieldValues).toEqual(values);
  expect((await readTimeline(store.db, imported.tags[0]))[0].payload.fieldValues).toEqual(values);
});
it("validates every unit before a transaction can commit and rolls back its tag counter and events", async () => {
  const [before] = await store.db
    .select()
    .from(s.assetTypes)
    .where(eq(s.assetTypes.key, "fluorimeter"));
  const events = await store.db.select().from(s.events);
  const assets = await store.db.select().from(s.assets);
  await expect(
    run({
      action: "register",
      assets: [
        {
          typeKey: "fluorimeter",
          serialNumber: "FIELD-BATCH-VALID",
          fieldValues: values,
        },
        {
          typeKey: "fluorimeter",
          serialNumber: "FIELD-BATCH-INVALID",
          fieldValues: { ...values, gain: 11 },
        },
      ],
    }),
  ).rejects.toThrow("Gain must be a number");
  expect(await store.db.select().from(s.assets)).toHaveLength(assets.length);
  expect(await store.db.select().from(s.events)).toHaveLength(events.length);
  expect(
    (await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.id, before.id)))[0].nextTag,
  ).toBe(before.nextTag);
});
it("rejects unknown, missing, wrong-type and invalid date values while accepting false and zero", async () => {
  for (const fieldValues of [
    { verified: false },
    { ...values, extra: 1 },
    { ...values, gain: "2" },
    { ...values, verified: "false" },
    { ...values, calibrated: "2026-02-30" },
    { ...values, label: "x".repeat(51) },
  ]) {
    await expect(
      run({
        action: "register",
        assets: [
          {
            typeKey: "fluorimeter",
            serialNumber: "FIELD-REJECTED",
            fieldValues,
          },
        ],
      }),
    ).rejects.toThrow();
  }
  expect(
    (await store.db.select().from(s.assets)).some((row) => row.serialNumber === "FIELD-REJECTED"),
  ).toBe(false);
  const result = await run({
    action: "register",
    assets: [
      {
        typeKey: "fluorimeter",
        serialNumber: "FIELD-ZERO",
        fieldValues: { gain: 0, verified: false },
      },
    ],
  });
  expect((await asset(result.tags[0])).fieldValues).toEqual({
    gain: 0,
    verified: false,
  });
});
it("updates unit values with before/after audit and rejects invalid edits or retired assets atomically", async () => {
  const result = await run({
    action: "register",
    assets: [
      {
        typeKey: "fluorimeter",
        serialNumber: "FIELD-EDIT",
        fieldValues: values,
      },
    ],
  });
  const tag = result.tags[0];
  const updated = { gain: 7, verified: true };
  await run({ action: "updateFields", tag, fieldValues: updated });
  expect((await asset(tag)).fieldValues).toEqual(updated);
  const timeline = await readTimeline(store.db, tag);
  expect(timeline[0]).toMatchObject({
    kind: "type_fields_updated",
    actor: member.id,
    payload: { before: values, values: updated },
  });
  await expect(
    run({
      action: "updateFields",
      tag,
      fieldValues: { gain: -1, verified: false },
    }),
  ).rejects.toThrow("Gain");
  expect((await asset(tag)).fieldValues).toEqual(updated);
  expect(await readTimeline(store.db, tag)).toHaveLength(timeline.length);
  await run({ action: "retire", tag, reason: "Done" }, admin);
  await expect(run({ action: "updateFields", tag, fieldValues: values })).rejects.toThrow(
    "retired",
  );
});
it("bounds definitions, rejects unsupported schema code and preserves admin ownership", async () => {
  await expect(
    run({
      action: "createType",
      key: "forbidden",
      name: "Forbidden",
      labelPrefix: "FOR",
    }),
  ).rejects.toThrow();
  const definitions: z.input<typeof typeFieldSchema>[] = [
    { bad: { type: "number", min: 10, max: 1 } },
    { bad: { type: "text", min: 1 } },
    { bad: { type: "text", maxLength: 2001 } },
    { "bad.key": { type: "text" } },
    { constructor: { type: "text" as const } },
    Object.fromEntries(
      Array.from({ length: 21 }, (_, i) => [`field${i}`, { type: "text" as const }]),
    ),
  ];
  for (const schema of definitions) {
    await expect(
      run(
        {
          action: "createType",
          key: "invalid_schema",
          name: "Invalid",
          labelPrefix: "INV",
          fieldSchema: schema,
        },
        admin,
      ),
    ).rejects.toThrow();
  }
  expect((await store.db.select().from(s.assetTypes)).map((row) => row.key)).toEqual([
    "fluorimeter",
  ]);
});
it("rejects malformed CSV JSON with row guidance before persistence", () => {
  expect(() =>
    parseImport('type,serial_number,field_values\nfluorimeter,CSV-BAD,"{"', "single", []),
  ).toThrow("CSV row 2: field_values");
});
