import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import ExcelJS from "exceljs";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { runApprovedErasure } from "../../../../privacy/application/services/privacy-owner.server.ts";
import { exportPersonalData } from "../../../../privacy/infrastructure/repositories/personal-data.repository.server.ts";
import {
  minimalMetadataFields,
  scientificMetadataFields,
  seedMetadataFields,
} from "../../../core/models/metadata.ts";
import {
  JII_SEED_ORGANIZATION,
  seedAuthorization,
} from "../../services/seed-authorization.server.ts";
import { cancelSowing } from "../cancel-sowing/cancel-sowing.server.ts";
import { confirmSowings } from "../confirm-sowings/confirm-sowings.server.ts";
import { createTrial } from "../create-trial/create-trial.server.ts";
import { getTrialDetails } from "../get-trial-details/get-trial-details.server.ts";
import { listMetadataSheetHistory } from "../list-metadata-sheet-history/list-metadata-sheet-history.server.ts";
import { previewMetadataSheet } from "../preview-metadata-sheet/preview-metadata-sheet.server.ts";
import { saveSowingDraft } from "../save-sowing-draft/save-sowing-draft.server.ts";
import { prepareMetadataSheet } from "./prepare-metadata-sheet.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
let principal = { id: "metadata-subject", accessStatus: "approved" };
let environment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: JII_SEED_ORGANIZATION,
    userIds: [principal.id],
  }),
};
let scope: { organizationId: string; collectionId: string; actorId: string };
let serial = 0;
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values([
    {
      ...principal,
      name: "Metadata researcher",
      email: "metadata-subject@example.test",
    },
    {
      id: "metadata-other",
      name: "Other researcher",
      email: "metadata-other@example.test",
      accessStatus: "approved",
    },
    {
      id: "metadata-admin",
      name: "Administrator",
      email: "metadata-admin@example.test",
      accessStatus: "approved",
      role: "admin",
    },
  ]);
  const [collection] = await store.db
    .select()
    .from(s.seedCollections)
    .where(eq(s.seedCollections.organizationId, JII_SEED_ORGANIZATION));
  scope = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: principal.id,
  };
  authorize = seedAuthorization(
    store.db,
    async () => principal,
    () => environment,
  );
});
afterAll(async () => {
  await store?.dispose();
});
async function fixture() {
  const trial = await createTrial(store.db, authorize, {
    requestId: randomUUID(),
    name: "Trial under test",
    season: "Autumn",
    site: "Greenhouse",
    experimentReference: null,
  });
  const [genotype] = await store.db
    .insert(s.seedGenotypes)
    .values({
      ...scope,
      code: `G-${++serial}`,
      name: "Barley example",
      aliases: ["private alias"],
    })
    .returning();
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({
      ...scope,
      code: `L-${serial}`,
      genotypeId: genotype.id,
      originTrial: "001",
      originYear: 2025,
      originSite: "Site example",
      originPlot: " A 01 ",
      originReplicate: "00",
      agreementSummary: "PRIVATE AGREEMENT",
      agreementUrl: "https://private.example.test",
    })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...scope,
      code: `P-${serial}`,
      labelCode: `S${String(serial).padStart(8, "0")}`,
      lotId: lot.id,
      stockUnit: "seeds",
      balance: "10000",
    })
    .returning();
  return { trialId: trial.trialId, packet, genotype, lot };
}
async function sow(trialId: string, packetId: string, identifier: string, confirm = true) {
  const draft = await saveSowingDraft(store.db, authorize, {
    requestId: randomUUID(),
    trialId,
    draftId: null,
    version: null,
    identifier,
    replicate: "01",
    packetId,
    unit: "seeds",
    amount: "1",
    sownOn: "2026-11-13",
  });
  if (!confirm) return null;
  const result = await confirmSowings(store.db, authorize, {
    requestId: randomUUID(),
    trialId,
    drafts: [{ draftId: draft.draftId, version: draft.version }],
  });
  return result;
}
async function readFile(data: string) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(Buffer.from(data, "base64")).buffer);
  return workbook.worksheets[0];
}
async function commands(requestId: string) {
  return store.db.select().from(s.seedCommands).where(eq(s.seedCommands.requestId, requestId));
}
it("preserves the pre-extraction metadata workbook bytes for every preset", async () => {
  const { trialId, packet } = await fixture();
  await sow(trialId, packet.id, " 001 ");
  await sow(trialId, packet.id, "=1+1");
  const hashes = [];
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  try {
    for (const fields of [minimalMetadataFields, scientificMetadataFields, seedMetadataFields]) {
      const output = await prepareMetadataSheet(store.db, authorize, {
        requestId: randomUUID(),
        trialId,
        fields: [...fields],
      });
      hashes.push(createHash("sha256").update(Buffer.from(output.data, "base64")).digest("hex"));
    }
  } finally {
    vi.useRealTimers();
  }
  expect(hashes).toEqual([
    "59a90cff346a30140c4f38decca9fdfe9eed48329fb4b2e19bdbf3233e10557a",
    "48a6ee06ceb7b26bda7d8331a9bbf8900731137bc35747d8f415214a11a7b2a2",
    "46bc7aec3f45acd2c5f7915c100a17625937cbe062a503903f9e4e38f47d40cb",
  ]);
});
it("exports the exact scoped lot mapping, selected provenance and no notes or author/tenant data", async () => {
  const { trialId, packet } = await fixture();
  for (const identifier of ["001", "A", "a", " A 01 ", "=1+1"])
    await sow(trialId, packet.id, identifier);
  const preview = await previewMetadataSheet(store.db, authorize, { trialId });
  expect(preview.rows.map((row) => row.plot_id)).toEqual(
    expect.arrayContaining(["001", "A", "a", " A 01 ", "=1+1"]),
  );
  expect(preview.rows).toHaveLength(5);
  const output = await prepareMetadataSheet(store.db, authorize, {
    requestId: randomUUID(),
    trialId,
    fields: [...seedMetadataFields],
  });
  const sheet = await readFile(output.data);
  expect(sheet.rowCount).toBe(6);
  expect(sheet.getRow(1).values).toEqual([undefined, ...seedMetadataFields]);
  const content = JSON.stringify(sheet.getSheetValues());
  expect(content).toContain(" A 01 ");
  expect(content).toContain("Barley example");
  expect(content).toContain("2026-11-13");
  expect(content).not.toMatch(
    /PRIVATE AGREEMENT|private alias|private\.example|Metadata researcher|metadata-subject|organizationId|actorId/,
  );
  const history = await listMetadataSheetHistory(store.db, authorize, {
    trialId,
  });
  expect(history.rows).toHaveLength(1);
  expect(Object.keys(history.rows[0]).sort()).toEqual(["author", "createdAt", "fields", "id"]);
  expect(history.rows[0].author).toBe("Metadata researcher");
  expect(history.rows[0].fields).toEqual([...seedMetadataFields]);
});
it("omits reused plots even with the same lot, marks a single cancelled sowing and keeps other rows downloadable", async () => {
  const { trialId, packet } = await fixture();
  await sow(trialId, packet.id, "kept");
  await sow(trialId, packet.id, "reused");
  await sow(trialId, packet.id, "cancelled");
  await sow(trialId, packet.id, "draft-only", false);
  const detail = await getTrialDetails(store.db, authorize, trialId);
  for (const name of ["reused", "cancelled"]) {
    const plot = detail.plots.find((plot) => plot.identifier === name);
    const sowing = detail.sowings.find(({ sowing }) => sowing.plotId === plot?.id);
    if (!sowing) throw new Error("Fixture sowing missing");
    await cancelSowing(store.db, authorize, {
      requestId: randomUUID(),
      sowingId: sowing.sowing.id,
      returnedAmount: "0",
      reason: "Not sown",
    });
  }
  await sow(trialId, packet.id, "reused");
  const preview = await previewMetadataSheet(store.db, authorize, { trialId });
  expect(preview.rows.map((row) => row.plot_id)).toEqual(["cancelled", "kept"]);
  expect(preview.rows[0].sowing_state).toBe("cancelled");
  expect(preview.excluded).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        identifier: "reused",
        reason: expect.stringContaining("reused across sowings"),
      }),
      expect.objectContaining({
        identifier: "draft-only",
        reason: "No confirmed sowing.",
      }),
    ]),
  );
  const sheet = await readFile(
    (
      await prepareMetadataSheet(store.db, authorize, {
        requestId: randomUUID(),
        trialId,
        fields: minimalMetadataFields,
      })
    ).data,
  );
  expect(sheet.rowCount).toBe(3);
  expect(JSON.stringify(sheet.getSheetValues())).not.toMatch(/reused|draft-only/);
});
it("rejects an empty export and leaves no receipt, command or audit event", async () => {
  const { trialId } = await fixture();
  const requestId = randomUUID();
  await expect(
    prepareMetadataSheet(store.db, authorize, {
      requestId,
      trialId,
      fields: minimalMetadataFields,
    }),
  ).rejects.toThrow("no eligible");
  expect(await commands(requestId)).toEqual([]);
  expect((await listMetadataSheetHistory(store.db, authorize, { trialId })).rows).toEqual([]);
});
it("refuses retry regeneration under the same request id and permits a new preparation", async () => {
  const { trialId, packet, genotype } = await fixture();
  await sow(trialId, packet.id, "001");
  const input = {
    requestId: randomUUID(),
    trialId,
    fields: [...seedMetadataFields],
  };
  await prepareMetadataSheet(store.db, authorize, input);
  await store.db
    .update(s.seedGenotypes)
    .set({ name: "Changed genotype" })
    .where(eq(s.seedGenotypes.id, genotype.id));
  await expect(prepareMetadataSheet(store.db, authorize, input)).rejects.toThrow(
    "already prepared",
  );
  const next = await prepareMetadataSheet(store.db, authorize, {
    ...input,
    requestId: randomUUID(),
  });
  expect(JSON.stringify((await readFile(next.data)).getSheetValues())).toContain(
    "Changed genotype",
  );
  expect((await listMetadataSheetHistory(store.db, authorize, { trialId })).rows).toHaveLength(2);
  expect(await commands(input.requestId)).toHaveLength(1);
});
it("rolls back generation and insertion failures atomically", async () => {
  const { trialId, packet } = await fixture();
  await sow(trialId, packet.id, "001");
  const input = {
    requestId: randomUUID(),
    trialId,
    fields: minimalMetadataFields,
  };
  const brokenWriter = async () => {
    throw new Error("secret raw generator details");
  };
  await expect(prepareMetadataSheet(store.db, authorize, input, brokenWriter)).rejects.toThrow(
    "Seed operation failed",
  );
  expect(await commands(input.requestId)).toEqual([]);
  await store.inspect`create function reject_metadata_fixture() returns trigger language plpgsql as $$ begin raise exception 'private receipt payload'; end $$`;
  await store.inspect`create trigger reject_metadata_fixture before insert on seed_metadata_exports for each row execute function reject_metadata_fixture()`;
  try {
    await expect(prepareMetadataSheet(store.db, authorize, input)).rejects.toThrow(
      "Seed operation failed",
    );
  } finally {
    await store.inspect`drop trigger reject_metadata_fixture on seed_metadata_exports`;
  }
  expect(await commands(input.requestId)).toEqual([]);
  expect((await listMetadataSheetHistory(store.db, authorize, { trialId })).rows).toEqual([]);
  await prepareMetadataSheet(store.db, authorize, input);
});
it("refuses foreign trial ids, scope injection, revoked membership and closure", async () => {
  const { trialId } = await fixture();
  const otherAuthorization = seedAuthorization(
    store.db,
    async () => ({ id: "metadata-other", accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: "metadata-foreign",
        userIds: ["metadata-other"],
      }),
    }),
  );
  await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "metadata-foreign", name: "Foreign" });
  await expect(previewMetadataSheet(store.db, otherAuthorization, { trialId })).rejects.toThrow(
    "not found",
  );
  await expect(listMetadataSheetHistory(store.db, otherAuthorization, { trialId })).rejects.toThrow(
    "not found",
  );
  await expect(
    prepareMetadataSheet(store.db, otherAuthorization, {
      requestId: randomUUID(),
      trialId,
      fields: minimalMetadataFields,
    }),
  ).rejects.toThrow("not found");
  await expect(
    prepareMetadataSheet(store.db, authorize, {
      requestId: randomUUID(),
      trialId,
      fields: minimalMetadataFields,
      actorId: "metadata-other",
    }),
  ).rejects.toThrow("Check the trial");
  const saved = environment;
  environment = { SEEDS_PILOT: "" };
  await expect(previewMetadataSheet(store.db, authorize, { trialId })).rejects.toThrow();
  environment = saved;
  await store.db.insert(s.accountClosures).values({ userId: principal.id });
  await expect(
    prepareMetadataSheet(store.db, authorize, {
      requestId: randomUUID(),
      trialId,
      fields: minimalMetadataFields,
    }),
  ).rejects.toThrow();
  await store.inspect`delete from account_closures where user_id=${principal.id}`;
});
it.each([false, true])(
  "paginates every preparation without repeats (submillisecond=%s)",
  async (submillisecond) => {
    const { trialId } = await fixture();
    const [command] = await store.db
      .insert(s.seedCommands)
      .values({
        ...scope,
        requestId: randomUUID(),
        kind: "fixture",
        payloadHash: "fixture",
        result: {},
      })
      .returning();
    // Unique commands maintain the real per-command receipt invariant.
    for (let i = 0; i < 53; i++) {
      const [next] =
        i === 0
          ? [command]
          : await store.db
              .insert(s.seedCommands)
              .values({
                ...scope,
                requestId: randomUUID(),
                kind: "fixture",
                payloadHash: "fixture",
                result: {},
              })
              .returning();
      await store.db.insert(s.seedMetadataExports).values({
        ...scope,
        trialId,
        commandId: next.id,
        fieldKeys: minimalMetadataFields,
        createdAt: submillisecond
          ? sql`'2026-11-13T00:00:00Z'::timestamptz + ${i + 1} * interval '1 microsecond'`
          : new Date("2026-11-13T00:00:00Z"),
      });
    }
    const first = await listMetadataSheetHistory(store.db, authorize, {
      trialId,
    });
    expect(first.rows).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await listMetadataSheetHistory(store.db, authorize, {
      trialId,
      cursor: first.nextCursor,
    });
    expect(second.rows).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.rows, ...second.rows].map((row) => row.id)).size).toBe(53);
  },
);
it("exports the member’s receipt references and pseudonymises authors without rewriting receipt facts", async () => {
  const { trialId, packet } = await fixture();
  await sow(trialId, packet.id, "privacy-plot");
  await prepareMetadataSheet(store.db, authorize, {
    requestId: randomUUID(),
    trialId,
    fields: minimalMetadataFields,
  });
  const before = await store.db
    .select()
    .from(s.seedMetadataExports)
    .where(eq(s.seedMetadataExports.trialId, trialId));
  const personal = await exportPersonalData(store.db, principal.id);
  expect(
    personal.seeds.actions
      .find((group) => group.table === "seed_metadata_exports")
      ?.records.map((row) => row.id),
  ).toContain(before[0].id);
  const caseId = randomUUID();
  await store.db.insert(s.privacyRequests).values({
    id: caseId,
    userId: principal.id,
    kind: "erasure",
    status: "approved",
    decidedBy: "metadata-admin",
    decisionReason: "Reviewed receipts",
  });
  await runApprovedErasure(drizzle(store.inspect, { schema: s }), caseId, "metadata-admin", true);
  const after = await store.db
    .select()
    .from(s.seedMetadataExports)
    .where(eq(s.seedMetadataExports.trialId, trialId));
  expect(after.map(({ actorId: _, ...facts }) => facts)).toEqual(
    before.map(({ actorId: _, ...facts }) => facts),
  );
  expect(after[0].actorId).not.toBe(principal.id);
  principal = { id: "metadata-other", accessStatus: "approved" };
  environment = {
    SEEDS_PILOT: JSON.stringify({
      organizationId: JII_SEED_ORGANIZATION,
      userIds: [principal.id],
    }),
  };
  expect((await listMetadataSheetHistory(store.db, authorize, { trialId })).rows[0].author).toBe(
    "Former account",
  );
});
it("runtime cannot update/delete/truncate receipts, and uncontrolled field keys are refused", async () => {
  const [rights] =
    await store.client`select has_table_privilege(current_user,'seed_metadata_exports','UPDATE') as update, has_table_privilege(current_user,'seed_metadata_exports','DELETE') as delete, has_table_privilege(current_user,'seed_metadata_exports','TRUNCATE') as truncate`;
  expect(rights).toEqual({ update: false, delete: false, truncate: false });
  await expect(
    store.db.execute(sql`update seed_metadata_exports set field_keys=ARRAY['private']`),
  ).rejects.toThrow();
});
