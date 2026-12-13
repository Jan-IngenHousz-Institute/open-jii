import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import {
  JII_SEED_ORGANIZATION,
  seedAuthorization,
} from "../../services/seed-authorization.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { cancelSowing } from "../cancel-sowing/cancel-sowing.server.ts";
import { createTrial } from "../create-trial/create-trial.server.ts";
import { previewSowingList } from "../preview-sowing-list/preview-sowing-list.server.ts";
import { saveSowingDraft } from "../save-sowing-draft/save-sowing-draft.server.ts";
import { confirmSowingList } from "./confirm-sowing-list.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let auth: SeedAuthorization;
let collectionId: string;
let serial = 0;
const environment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: JII_SEED_ORGANIZATION,
    userIds: ["import-pilot", "second-pilot"],
  }),
};
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values(
    ["import-pilot", "second-pilot"].map((id) => ({
      id,
      name: id,
      email: `${id}@example.test`,
      accessStatus: "approved",
    })),
  );
  collectionId = (await store.db.select().from(s.seedCollections))[0].id;
  auth = seedAuthorization(
    store.db,
    async () => ({ id: "import-pilot", accessStatus: "approved" }),
    () => environment,
  );
});
afterAll(async () => {
  await store?.dispose();
});
async function fixture(balance: string | null = "100", stockUnit = "seeds") {
  const { trialId } = await createTrial(store.db, auth, {
    requestId: randomUUID(),
    name: "Import trial",
    season: "2026",
    site: "Lab",
    experimentReference: null,
  });
  const code = String(++serial);
  const owner = {
    organizationId: JII_SEED_ORGANIZATION,
    collectionId,
    actorId: "import-pilot",
  };
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: `L-${code}` })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      lotId: lot.id,
      code: `P-${code}`,
      labelCode: `S${code.padStart(8, "0")}`,
      balance,
      stockUnit,
    })
    .returning();
  return { trialId, lot, packet, owner };
}
const csv = (lines: string[]) =>
  `plot_identifier,replicate,lot_code,amount,packet_code\n${lines.join("\n")}`;
const input = (trialId: string, text: string) => ({
  trialId,
  sownOn: "2026-11-13",
  csv: text,
});
async function balance(packetId: string) {
  return (await store.db.select().from(s.seedPackets).where(eq(s.seedPackets.id, packetId)))[0]
    .balance;
}
it("previews exact strings, unknown/ambiguous lots, unknown stock and cumulative demand without writing", async () => {
  const f = await fixture("10");
  const before = await store.inspect`select count(*) from seed_commands`;
  const preview = await previewSowingList(
    store.db,
    auth,
    input(
      f.trialId,
      csv([`" 001 ",01,${f.lot.code},6,`, `002,01,${f.lot.code},5,`, `003,01,unknown,1,`]),
    ),
  );
  expect(preview.rows[0]).toMatchObject({
    identifier: " 001 ",
    replicate: "01",
    errors: [],
    unit: "seeds",
  });
  expect(preview.rows[1].errors.join()).toContain("Too little");
  expect(preview.rows[2].errors.join()).toContain("Unknown lot");
  expect(preview.canConfirm).toBe(false);
  expect(await store.inspect`select count(*) from seed_commands`).toEqual(before);
  expect(await balance(f.packet.id)).toBe("10.000");
  await store.db.insert(s.seedPackets).values({
    ...f.owner,
    lotId: f.lot.id,
    code: `P-extra-${serial}`,
    labelCode: `S${String(serial + 500).padStart(8, "0")}`,
    balance: null,
    stockUnit: "seeds",
  });
  expect(
    (
      await previewSowingList(store.db, auth, input(f.trialId, csv([`001,01,${f.lot.code},1,`])))
    ).rows[0].errors.join(),
  ).toContain("packet_code");
  const selected = await previewSowingList(
    store.db,
    auth,
    input(f.trialId, csv([`001,01,${f.lot.code},1,${f.packet.code}`])),
  );
  expect(selected.canConfirm).toBe(true);
  const unknown = await fixture(null);
  expect(
    (
      await previewSowingList(
        store.db,
        auth,
        input(unknown.trialId, csv([`001,01,${unknown.lot.code},1,`])),
      )
    ).rows[0].errors.join(),
  ).toContain("unknown");
});
it("confirms mixed packet units atomically and replays reordered/requoted content after cancellation", async () => {
  const f = await fixture();
  const g = await fixture("1", "grams");
  const lines = [
    `" 001 ",01,${f.lot.code},10,${f.packet.code}`,
    `002,02,${g.lot.code},0.125,${g.packet.code}`,
  ];
  const value = input(f.trialId, csv(lines));
  expect((await previewSowingList(store.db, auth, value)).canConfirm).toBe(true);
  const [result, simultaneous] = await Promise.all([
    confirmSowingList(store.db, auth, value),
    confirmSowingList(store.db, auth, value),
  ]);
  expect(simultaneous).toEqual(result);
  expect(result.sowingIds).toHaveLength(2);
  expect(await balance(f.packet.id)).toBe("90.000");
  expect(await balance(g.packet.id)).toBe("0.875");
  const count = await store.inspect`select count(*) from seed_commands`;
  expect(
    await confirmSowingList(store.db, auth, input(f.trialId, csv([...lines].reverse()))),
  ).toEqual(result);
  expect(await store.inspect`select count(*) from seed_commands`).toEqual(count);
  await cancelSowing(store.db, auth, {
    requestId: randomUUID(),
    sowingId: result.sowingIds[0],
    returnedAmount: "10",
    reason: "All returned",
  });
  expect(await confirmSowingList(store.db, auth, value)).toEqual(result);
  expect(await balance(f.packet.id)).toBe("100.000");
  expect((await previewSowingList(store.db, auth, value)).alreadyImported).toBe(true);
  const secondAuthorization = seedAuthorization(
    store.db,
    async () => ({ id: "second-pilot", accessStatus: "approved" }),
    () => environment,
  );
  expect((await previewSowingList(store.db, secondAuthorization, value)).alreadyImported).toBe(
    true,
  );
  await expect(confirmSowingList(store.db, secondAuthorization, value)).rejects.toThrow(
    "already imported",
  );
  const plots = await store.db.select().from(s.seedPlots).where(eq(s.seedPlots.trialId, f.trialId));
  expect(plots.find((p) => p.identifier === " 001 ")?.replicate).toBe("01");
});
it("rechecks stock and plot conflicts at confirmation, rejecting every row together", async () => {
  const f = await fixture("10");
  const value = input(f.trialId, csv([`001,01,${f.lot.code},6,`, `002,01,${f.lot.code},4,`]));
  expect((await previewSowingList(store.db, auth, value)).canConfirm).toBe(true);
  const competing = await createTrial(store.db, auth, {
    requestId: randomUUID(),
    name: "Competing",
    season: "2026",
    site: "Lab",
    experimentReference: null,
  });
  await confirmSowingList(
    store.db,
    auth,
    input(competing.trialId, csv([`other,01,${f.lot.code},1,`])),
  );
  await expect(confirmSowingList(store.db, auth, value)).rejects.toThrow("nothing was imported");
  expect(
    await store.db.select().from(s.seedPlots).where(eq(s.seedPlots.trialId, f.trialId)),
  ).toHaveLength(0);
  expect(await balance(f.packet.id)).toBe("9.000");
  const duplicate = await previewSowingList(
    store.db,
    auth,
    input(f.trialId, csv([`001,01,${f.lot.code},1,`, `001,02,${f.lot.code},1,`])),
  );
  expect(duplicate.rows.every((r) => r.errors.some((e) => e.includes("more than once")))).toBe(
    true,
  );
  const saved = await saveSowingDraft(store.db, auth, {
    requestId: randomUUID(),
    trialId: f.trialId,
    draftId: null,
    version: null,
    identifier: "draft",
    replicate: "01",
    packetId: f.packet.id,
    unit: "seeds",
    amount: "1",
    sownOn: "2026-11-13",
  });
  expect(saved.draftId).toBeTruthy();
  expect(
    (
      await previewSowingList(store.db, auth, input(f.trialId, csv([`draft,01,${f.lot.code},1,`])))
    ).rows[0].errors.join(),
  ).toContain("already has a draft");
});
it("rolls back plots, all 200 stock effects, facts, events and the receipt when the 200th sowing fails", async () => {
  const f = await fixture("1000");
  const value = input(
    f.trialId,
    csv(Array.from({ length: 200 }, (_, i) => `${String(i).padStart(3, "0")},01,${f.lot.code},1,`)),
  );
  expect((await previewSowingList(store.db, auth, value)).canConfirm).toBe(true);
  const before =
    await store.inspect`select (select count(*) from seed_commands) commands,(select count(*) from seed_events) events,(select count(*) from seed_stock_movements) movements,(select count(*) from seed_sowings) sowings`;
  await store.inspect.unsafe(
    `CREATE FUNCTION reject_last_import_sowing() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF (SELECT identifier FROM seed_plots WHERE id=NEW.plot_id)='199' THEN RAISE EXCEPTION 'injected final row failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_last_import_sowing BEFORE INSERT ON seed_sowings FOR EACH ROW EXECUTE FUNCTION reject_last_import_sowing()`,
  );
  try {
    await expect(confirmSowingList(store.db, auth, value)).rejects.toThrow();
  } finally {
    await store.inspect.unsafe(
      "DROP TRIGGER reject_last_import_sowing ON seed_sowings; DROP FUNCTION reject_last_import_sowing()",
    );
  }
  expect(
    await store.inspect`select (select count(*) from seed_commands) commands,(select count(*) from seed_events) events,(select count(*) from seed_stock_movements) movements,(select count(*) from seed_sowings) sowings`,
  ).toEqual(before);
  expect(
    await store.db.select().from(s.seedPlots).where(eq(s.seedPlots.trialId, f.trialId)),
  ).toHaveLength(0);
  expect(await balance(f.packet.id)).toBe("1000.000");
  const result = await confirmSowingList(store.db, auth, value);
  expect(result.sowingIds).toHaveLength(200);
  expect(await balance(f.packet.id)).toBe("800.000");
});
it("fails closed for foreign trial/lot/packet references and projects no internal identity fields", async () => {
  const f = await fixture();
  const foreignAuthorization = seedAuthorization(
    store.db,
    async () => ({ id: "import-pilot", accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: "missing-org",
        userIds: ["import-pilot"],
      }),
    }),
  );
  await expect(
    previewSowingList(
      store.db,
      foreignAuthorization,
      input(f.trialId, csv([`001,01,${f.lot.code},1,`])),
    ),
  ).rejects.toThrow();
  const [otherCollection] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "foreign-org", name: "Foreign" })
    .returning();
  await store.db.insert(s.seedLots).values({
    organizationId: "foreign-org",
    collectionId: otherCollection.id,
    actorId: "import-pilot",
    code: "L-foreign",
  });
  expect(
    (
      await previewSowingList(store.db, auth, input(f.trialId, csv(["001,01,L-foreign,1,"])))
    ).rows[0].errors.join(),
  ).toContain("Unknown lot");
  await expect(
    previewSowingList(store.db, auth, {
      ...input(f.trialId, csv([`001,01,${f.lot.code},1,`])),
      collectionId: otherCollection.id,
    }),
  ).rejects.toThrow("Choose a trial");
  const badPacket = await previewSowingList(
    store.db,
    auth,
    input(f.trialId, csv([`001,01,${f.lot.code},1,foreign`])),
  );
  expect(badPacket.canConfirm).toBe(false);
  function walk(v: unknown) {
    if (v && typeof v === "object")
      for (const [k, c] of Object.entries(v)) {
        expect(["actorId", "organizationId", "collectionId", "commandId"]).not.toContain(k);
        walk(c);
      }
  }
  walk(await previewSowingList(store.db, auth, input(f.trialId, csv([`001,01,${f.lot.code},1,`]))));
});
