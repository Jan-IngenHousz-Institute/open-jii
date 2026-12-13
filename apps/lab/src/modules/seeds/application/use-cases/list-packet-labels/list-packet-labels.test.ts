import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { seedAuthorization } from "../../services/seed-authorization.server.ts";
import { registerGenotype } from "../register-genotype/register-genotype.server.ts";
import { registerLot } from "../register-lot/register-lot.server.ts";
import { resolvePacketLabel } from "../resolve-packet-label/resolve-packet-label.server.ts";
import { listPacketLabels } from "./list-packet-labels.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>, other: ReturnType<typeof seedAuthorization>;
let genotype: { id: string; code: string };
let first: Awaited<ReturnType<typeof registerLot>>;
let second: typeof first;
const actor = { id: "label-member", accessStatus: "approved" };
const environment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
    userIds: [actor.id],
  }),
};
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values({
    ...actor,
    name: "Label member",
    email: "label-private@example.invalid",
  });
  authorize = seedAuthorization(
    store.db,
    async () => actor,
    () => environment,
  );
  await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "other-label-org", name: "Foreign" });
  other = seedAuthorization(
    store.db,
    async () => actor,
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: "other-label-org",
        userIds: [actor.id],
      }),
    }),
  );
  genotype = await registerGenotype(store.db, authorize, {
    requestId: randomUUID(),
    name: "Example genotype",
  });
  first = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    genotypeId: genotype.id,
    stockUnit: "grams",
    originPlot: "0007",
  });
  second = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    genotypeId: genotype.id,
    stockUnit: "seeds",
    originPlot: "0070",
  });
});
afterAll(async () => {
  await store?.dispose();
});
it("resolves permanent codes only in fresh scope and opens the exact existing packet", async () => {
  const [label] = await listPacketLabels(store.db, authorize, {
    kind: "lot",
    id: first.id,
  });
  expect(label).toMatchObject({
    packetId: first.packetId,
    lot: { id: first.id, code: first.code },
    originPlot: "0007",
    genotype: { code: genotype.code, name: "Example genotype" },
  });
  expect(label.scanText).toBe(`https://lab.openjii.org/l/${label.labelCode}`);
  expect(await resolvePacketLabel(store.db, authorize, label.labelCode)).toEqual({
    lotCode: first.code,
    packetId: first.packetId,
  });
  await expect(resolvePacketLabel(store.db, other, label.labelCode)).rejects.toThrow(
    "Seed record was not found",
  );
  await expect(resolvePacketLabel(store.db, other, "SZZZZZZZZ")).rejects.toThrow(
    "Seed record was not found",
  );
});
it("supports genotype and structural result sources, preserves queue order and refuses any foreign/missing packet", async () => {
  expect(
    (
      await listPacketLabels(store.db, authorize, {
        kind: "genotype",
        id: genotype.id,
      })
    ).map((row) => row.packetId),
  ).toEqual([first.packetId, second.packetId]);
  expect(
    (
      await listPacketLabels(store.db, authorize, {
        kind: "packets",
        packetIds: [second.packetId, first.packetId, second.packetId],
      })
    ).map((row) => row.packetId),
  ).toEqual([second.packetId, first.packetId]);
  await expect(
    listPacketLabels(store.db, authorize, {
      kind: "packets",
      packetIds: [first.packetId, randomUUID()],
    }),
  ).rejects.toThrow("Seed record was not found");
  await expect(listPacketLabels(store.db, other, { kind: "lot", id: first.id })).rejects.toThrow(
    "Seed record was not found",
  );
});
it("reprints identical codes with no lot, stock, command or event writes and no actor metadata", async () => {
  const counts = async () => ({
    packets: (await store.db.select().from(s.seedPackets)).length,
    lots: (await store.db.select().from(s.seedLots)).length,
    events: (await store.db.select().from(s.seedEvents)).length,
    movements: (await store.db.select().from(s.seedStockMovements)).length,
    commands: (await store.db.select().from(s.seedCommands)).length,
  });
  const before = await counts();
  const one = await listPacketLabels(store.db, authorize, {
    kind: "lot",
    id: first.id,
  });
  expect(await listPacketLabels(store.db, authorize, { kind: "lot", id: first.id })).toEqual(one);
  expect(await counts()).toEqual(before);
  for (const value of [
    actor.id,
    "label-private@example.invalid",
    "actorId",
    "organizationId",
    "collectionId",
  ])
    expect(JSON.stringify(one)).not.toContain(value);
  const saved = environment.SEEDS_PILOT;
  environment.SEEDS_PILOT = "";
  try {
    await expect(
      listPacketLabels(store.db, authorize, { kind: "lot", id: first.id }),
    ).rejects.toThrow("Seeds are unavailable");
    await expect(resolvePacketLabel(store.db, authorize, one[0].labelCode)).rejects.toThrow(
      "Seeds are unavailable",
    );
  } finally {
    environment.SEEDS_PILOT = saved;
  }
});
it("refuses an oversized lot selection as a whole instead of truncating labels", async () => {
  const lot = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    stockUnit: "seeds",
  });
  const [original] = await store.db.select().from(s.seedPackets);
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const code = (i: number) =>
    `SZ${Array.from({ length: 7 }, (_, n) => alphabet[Math.floor(i / 32 ** n) % 32])
      .reverse()
      .join("")}`;
  await store.db.insert(s.seedPackets).values(
    Array.from({ length: 250 }, (_, i) => ({
      organizationId: original.organizationId,
      collectionId: original.collectionId,
      actorId: actor.id,
      lotId: lot.id,
      stockUnit: "seeds",
      code: `LIMIT-${i}`,
      labelCode: code(i),
    })),
  );
  await expect(listPacketLabels(store.db, authorize, { kind: "lot", id: lot.id })).rejects.toThrow(
    "250",
  );
});

it("prints the dev origin for the same permanent packet code in dev", async () => {
  vi.stubEnv("LAB_ENVIRONMENT", "dev");
  vi.stubEnv("BETTER_AUTH_URL", "https://lab.dev.openjii.org");
  try {
    const [label] = await listPacketLabels(store.db, authorize, {
      kind: "lot",
      id: first.id,
    });
    expect(label.scanText).toBe(`https://lab.dev.openjii.org/l/${label.labelCode}`);
  } finally {
    vi.unstubAllEnvs();
  }
});
