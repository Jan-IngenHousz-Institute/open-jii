import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { createSeedLotSchema } from "../../../core/models/registration.ts";
import { seedAuthorization } from "../../services/seed-authorization.server.ts";
import { getGenotypeDetails } from "../get-genotype-details/get-genotype-details.server.ts";
import { getGenotypeRecord } from "../get-genotype-record/get-genotype-record.server.ts";
import { getLotDetails } from "../get-lot-details/get-lot-details.server.ts";
import { getLotRecord } from "../get-lot-record/get-lot-record.server.ts";
import { getRegistrationOverview } from "../get-registration-overview/get-registration-overview.server.ts";
import { listLotEventRecords } from "../list-lot-event-records/list-lot-event-records.server.ts";
import { listLotRecords } from "../list-lot-records/list-lot-records.server.ts";
import { registerGenotype } from "../register-genotype/register-genotype.server.ts";
import { registerLot } from "./register-lot.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
let second: ReturnType<typeof seedAuthorization>;
const environment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
    userIds: ["registration-pilot"],
  }),
};
const principal = { id: "registration-pilot", accessStatus: "approved" };
const otherPrincipal = { id: "other-pilot", accessStatus: "approved" };
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values(
    [principal, otherPrincipal].map((p) => ({
      ...p,
      name: "Registration fixture",
      email: `${p.id}@example.test`,
    })),
  );
  await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "registration-other-org", name: "Second" });
  authorize = seedAuthorization(
    store.db,
    async () => principal,
    () => environment,
  );
  second = seedAuthorization(
    store.db,
    async () => otherPrincipal,
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: "registration-other-org",
        userIds: [otherPrincipal.id],
      }),
    }),
  );
});
afterAll(async () => {
  await store?.dispose();
});
it("creates permanent genotype codes, aliases and source reference with one audited receipt", async () => {
  const input = {
    requestId: randomUUID(),
    name: "  Example line  ",
    aliases: ["Alias A", "Alias B"],
    sourceReference: "Accession 001",
  };
  const first = await registerGenotype(store.db, authorize, input);
  const replay = await registerGenotype(store.db, authorize, input);
  expect(replay).toEqual(first);
  expect(first.code).toBe("G-000001");
  const record = await getGenotypeRecord(store.db, authorize, first.code);
  expect(record).toMatchObject({
    name: "Example line",
    aliases: input.aliases,
    sourceReference: "Accession 001",
    actorId: principal.id,
  });
  expect(
    await store.db
      .select()
      .from(s.seedCommands)
      .where(eq(s.seedCommands.requestId, input.requestId)),
  ).toHaveLength(1);
  await expect(
    registerGenotype(store.db, authorize, {
      ...input,
      name: "Changed details",
    }),
  ).rejects.toThrow("already used");
});
it("registers distinct lots from different trials/years and exactly one initially unknown packet per lot", async () => {
  const genotype = await registerGenotype(store.db, authorize, {
    requestId: randomUUID(),
    name: "One genotype",
  });
  const firstInput = {
    requestId: randomUUID(),
    genotypeId: genotype.id,
    stockUnit: "grams" as const,
    originTrial: "Trial A",
    originYear: 2025,
    originPlot: " 001 ",
    originReplicate: "01",
    agreementSummary: "Research use",
    agreementUrl: "https://example.test/agreement",
  };
  const one = await registerLot(store.db, authorize, firstInput);
  const two = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    genotypeId: genotype.id,
    stockUnit: "seeds",
    originTrial: "Trial B",
    originYear: 2026,
  });
  expect(one.code).not.toBe(two.code);
  expect(await registerLot(store.db, authorize, firstInput)).toEqual(one);
  expect(await listLotRecords(store.db, authorize, genotype.id)).toHaveLength(2);
  const lot = await getLotRecord(store.db, authorize, one.code);
  expect(lot).toMatchObject({
    genotypeId: genotype.id,
    originPlot: " 001 ",
    originReplicate: "01",
    originYear: 2025,
    originSite: null,
    agreementSummary: "Research use",
    agreementUrl: firstInput.agreementUrl,
  });
  expect(lot.packets).toHaveLength(1);
  expect(lot.packets[0]).toMatchObject({
    id: one.packetId,
    balance: null,
    stockUnit: "grams",
    placeId: null,
  });
  expect(lot.packets[0].labelCode).toMatch(/^S[0-9A-HJKMNP-TV-Z]{8}$/);
  expect((await listLotEventRecords(store.db, authorize, lot.id)).map((e) => e.kind)).toEqual([
    "lot_created",
  ]);
});
it("supports unassigned genotypes and unknown origins without invented values", async () => {
  const created = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    stockUnit: "seeds",
  });
  const lot = await getLotRecord(store.db, authorize, created.code);
  expect(lot).toMatchObject({
    genotypeId: null,
    originTrial: null,
    originYear: null,
    originSite: null,
    originPlot: null,
    originReplicate: null,
    agreementSummary: null,
    agreementUrl: null,
  });
});
it("scopes creation and all relationships to the authenticated organization", async () => {
  const other = await registerGenotype(store.db, second, {
    requestId: randomUUID(),
    name: "Other confidential line",
  });
  const before = await listLotRecords(store.db, authorize);
  await expect(
    registerLot(store.db, authorize, {
      requestId: randomUUID(),
      stockUnit: "seeds",
      genotypeId: other.id,
    }),
  ).rejects.toThrow("Seed record was not found");
  expect(await listLotRecords(store.db, authorize)).toHaveLength(before.length);
  expect(other.code).toBe("G-000001");
});
it("handles concurrent retries as one lot, packet, event and receipt", async () => {
  const requestId = randomUUID();
  const results = await Promise.all(
    Array.from({ length: 8 }, () =>
      registerLot(store.db, authorize, { requestId, stockUnit: "seeds" }),
    ),
  );
  expect(new Set(results.map((r) => r.id)).size).toBe(1);
  expect(
    await store.db.select().from(s.seedPackets).where(eq(s.seedPackets.lotId, results[0].id)),
  ).toHaveLength(1);
  expect(
    await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.lotId, results[0].id)),
  ).toHaveLength(1);
  expect(
    await store.db.select().from(s.seedCommands).where(eq(s.seedCommands.requestId, requestId)),
  ).toHaveLength(1);
});
it("rolls all registration effects and counters back if the audit write fails", async () => {
  const before = await listLotRecords(store.db, authorize);
  await store.inspect`create function fail_seed_registration_audit() returns trigger language plpgsql as $$ begin raise exception 'audit fixture failure'; end; $$`;
  await store.inspect`create trigger seed_registration_audit_fixture before insert on seed_events for each row execute function fail_seed_registration_audit()`;
  const input = { requestId: randomUUID(), stockUnit: "grams" as const };
  try {
    await expect(registerLot(store.db, authorize, input)).rejects.toThrow("Seed operation failed");
  } finally {
    await store.inspect`drop trigger seed_registration_audit_fixture on seed_events`;
  }
  expect(await listLotRecords(store.db, authorize)).toHaveLength(before.length);
  expect(
    await store.db
      .select()
      .from(s.seedCommands)
      .where(eq(s.seedCommands.requestId, input.requestId)),
  ).toHaveLength(0);
  await registerLot(store.db, authorize, input);
});
it("rejects invalid units and unsafe document links before creating records", () => {
  for (const input of [
    { stockUnit: "kg" },
    { stockUnit: "grams", agreementUrl: "javascript:alert(1)" },
    { stockUnit: "seeds", originYear: 0 },
  ]) {
    expect(createSeedLotSchema.safeParse({ requestId: randomUUID(), ...input }).success).toBe(
      false,
    );
  }
});
it("does not recycle a permanent code that already exists", async () => {
  const scope = await second.read();
  await store.db.insert(s.seedGenotypes).values({
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: scope.actorId,
    code: "G-000002",
    name: "Pre-existing accession",
  });
  const created = await registerGenotype(store.db, second, {
    requestId: randomUUID(),
    name: "Next line",
  });
  expect(created.code).toBe("G-000003");
});
it("scopes registration-page queries independently with overlapping codes", async () => {
  const otherLot = await registerLot(store.db, second, {
    requestId: randomUUID(),
    stockUnit: "grams",
  });
  const overview = await getRegistrationOverview(store.db, authorize);
  expect(overview.genotypes.some((g) => g.name === "Other confidential line")).toBe(false);
  expect(overview.genotypes[0]).not.toHaveProperty("actorId");
  expect((await getGenotypeDetails(store.db, authorize, "G-000001")).genotype.name).toBe(
    "Example line",
  );
  expect((await getGenotypeDetails(store.db, second, "G-000001")).genotype.name).toBe(
    "Other confidential line",
  );
  expect((await getLotDetails(store.db, authorize, otherLot.code)).lot.id).not.toBe(otherLot.id);
  expect((await getLotDetails(store.db, second, otherLot.code)).lot.id).toBe(otherLot.id);
  const scope = await second.read();
  await store.db.insert(s.seedLots).values({
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: scope.actorId,
    code: "foreign-only",
  });
  await expect(getLotDetails(store.db, authorize, "foreign-only")).rejects.toThrow(
    "Seed record was not found",
  );
});
it("refuses registration after the pilot closes without writing a receipt", async () => {
  const setting = environment.SEEDS_PILOT;
  const requestId = randomUUID();
  environment.SEEDS_PILOT = "";
  try {
    await expect(
      registerLot(store.db, authorize, {
        requestId,
        stockUnit: "seeds",
      }),
    ).rejects.toThrow("Seeds are unavailable");
  } finally {
    environment.SEEDS_PILOT = setting;
  }
  expect(
    await store.db.select().from(s.seedCommands).where(eq(s.seedCommands.requestId, requestId)),
  ).toHaveLength(0);
});

it("normalizes whitespace-only unknowns while keeping meaningful identifiers exact", () => {
  const value = createSeedLotSchema.parse({
    requestId: randomUUID(),
    stockUnit: "grams",
    originTrial: "   ",
    originPlot: " 001 ",
    originReplicate: "\t",
  });
  expect(value.originTrial).toBeNull();
  expect(value.originReplicate).toBeNull();
  expect(value.originPlot).toBe(" 001 ");
});
