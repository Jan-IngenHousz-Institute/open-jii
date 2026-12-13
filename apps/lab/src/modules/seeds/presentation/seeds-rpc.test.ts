import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as s from "../../../db/schema.ts";
import { testDatabase } from "../../../testing/database.ts";
import { TERMS_VERSION } from "../../identity/core/models/terms-version.ts";
import { seedAuthorization } from "../application/services/seed-authorization.server.ts";
import { recordCross } from "../application/use-cases/record-cross/record-cross.server.ts";
import {
  assignSeedCrossGenotype,
  getSeedCrossGenotypeOptions,
} from "./seeds-genotype-assignment.functions.ts";
import {
  getSeedLotObservations,
  getSeedObservationTypes,
  getSeedSowingObservations,
  recordSeedObservation,
  saveSeedObservationType,
} from "./seeds-observations.functions.ts";

const runtime = vi.hoisted(() => ({
  database: vi.fn(),
  session: vi.fn(),
  header: vi.fn(),
  status: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: () => {
    let schema: { parse: (value: unknown) => unknown } | undefined;
    const builder = {
      validator: (validator: typeof schema) => {
        schema = validator;
        return builder;
      },
      handler:
        (handler: (context: { data: unknown }) => unknown) =>
        async (options?: { data?: unknown }) =>
          handler({ data: schema ? schema.parse(options?.data) : undefined }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: () => new Headers(),
  getCookie: () => undefined,
  setResponseHeader: runtime.header,
  setResponseStatus: runtime.status,
}));
vi.mock("../../identity/infrastructure/better-auth/auth.server.ts", () => ({
  auth: () => ({ api: { getSession: runtime.session } }),
}));
vi.mock("../../../db/client.server.ts", () => ({ database: runtime.database }));

import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import { exportSeedLots, getSeedLots } from "./seeds-finder.functions.ts";
import { getSeedLotHistory } from "./seeds-history.functions.ts";
import {
  createSeedGenotype,
  createSeedLot,
  getSeedGenotype,
  getSeedLot,
  getSeedOverview,
} from "./seeds-registration.functions.ts";
import {
  getSeedLotStatus,
  getSeedLotStatuses,
  getSeedStatusSettings,
  setSeedDefaultThresholds,
  setSeedLotLifecycle,
  setSeedLotThreshold,
} from "./seeds-status.functions.ts";
import { getSeedStock, recordSeedStock } from "./seeds-stock.functions.ts";
import { getSeedCollection, getSeedsAvailability } from "./seeds.functions.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const pilot = { id: "seed-rpc-pilot", accessStatus: "approved", role: "user" };
function session(actor: typeof pilot | null) {
  runtime.session.mockResolvedValue(actor ? { user: actor, session: { id: "fixture" } } : null);
}
beforeAll(async () => {
  store = await testDatabase(3, true);
  runtime.database.mockReturnValue(store);
  vi.stubEnv("AUTH_PROVIDERS", "github");
  vi.stubEnv("AUTH_GITHUB_CLIENT_ID", "fixture");
  vi.stubEnv("AUTH_GITHUB_CLIENT_SECRET", "fixture");
  vi.stubEnv(
    "SEEDS_PILOT",
    JSON.stringify({
      organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      userIds: [pilot.id],
    }),
  );
  await store.db.insert(s.user).values(
    [pilot.id, "non-pilot-admin"].map((id) => ({
      id,
      name: "Fixture",
      email: `${id}@example.test`,
      accessStatus: "approved",
    })),
  );
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await store?.dispose();
});
it("refuses anonymous, pending and unaccepted-terms calls before returning seed data", async () => {
  session(null);
  await expect(getSeedCollection()).rejects.toThrow("Unauthorized");
  await expect(getSeedLots({ data: {} })).rejects.toThrow("Unauthorized");
  await expect(exportSeedLots({ data: {} })).rejects.toThrow("Unauthorized");
  await expect(getSeedStock({ data: { packetId: randomUUID() } })).rejects.toThrow("Unauthorized");
  await expect(
    recordSeedStock({
      data: {
        requestId: randomUUID(),
        packetId: randomUUID(),
        kind: "receipt",
        amount: "1",
        reason: "Anonymous",
      },
    }),
  ).rejects.toThrow("Unauthorized");
  await expect(getSeedLotHistory({ data: { lotId: randomUUID() } })).rejects.toThrow(
    "Unauthorized",
  );
  session({ ...pilot, accessStatus: "pending" });
  await expect(getSeedCollection()).rejects.toThrow();
  session(pilot);
  await expect(getSeedCollection()).rejects.toThrow("Accept the current terms");
  await expect(getSeedLots({ data: {} })).rejects.toThrow("Accept the current terms");
  await expect(exportSeedLots({ data: {} })).rejects.toThrow("Accept the current terms");
  await expect(getSeedLotHistory({ data: { lotId: randomUUID() } })).rejects.toThrow(
    "Accept the current terms",
  );
  await store.db.insert(s.termsAcceptances).values(
    [pilot.id, "non-pilot-admin"].map((userId) => ({
      userId,
      version: TERMS_VERSION,
    })),
  );
});
it("does not treat an approved administrator as a pilot", async () => {
  session({ ...pilot, id: "non-pilot-admin", role: "admin" });
  expect(await getSeedsAvailability()).toBe(false);
  await expect(getSeedCollection()).rejects.toThrow("Seeds are unavailable");
  await expect(getSeedLots({ data: {} })).rejects.toThrow("Seeds are unavailable");
  await expect(exportSeedLots({ data: {} })).rejects.toThrow("Seeds are unavailable");
  await expect(getSeedStock({ data: { packetId: randomUUID() } })).rejects.toThrow(
    "Seeds are unavailable",
  );
  await expect(getSeedLotHistory({ data: { lotId: randomUUID() } })).rejects.toThrow(
    "Seeds are unavailable",
  );
});
it("admits a real guarded pilot call, sets no-store, and refuses it after closing", async () => {
  session(pilot);
  expect(await getSeedsAvailability()).toBe(true);
  const collection = await getSeedCollection();
  expect(collection).toMatchObject({ name: "JII seed collection" });
  expect(collection).not.toHaveProperty("id");
  expect(collection).not.toHaveProperty("organizationId");
  const request = {
    requestId: randomUUID(),
    name: "RPC genotype",
    actorId: "non-pilot-admin",
    organizationId: "forged",
    collectionId: randomUUID(),
  };
  const genotype = await createSeedGenotype({ data: request });
  const details = await getSeedGenotype({ data: { code: genotype.code } });
  expect(details.genotype).not.toHaveProperty("actorId");
  expect(details.genotype).not.toHaveProperty("organizationId");
  const [stored] = await store.db
    .select()
    .from(s.seedGenotypes)
    .where(eq(s.seedGenotypes.id, genotype.id));
  expect(stored.actorId).toBe(pilot.id);
  expect(stored.organizationId).toBe("1beb5413-3b39-4d16-81b9-87ea686dfb45");
  const lot = await createSeedLot({
    data: {
      requestId: randomUUID(),
      genotypeId: genotype.id,
      stockUnit: "seeds",
      originPlot: "001",
    },
  });
  const history = await getSeedLotHistory({ data: { lotId: lot.id } });
  expect(history.events).toHaveLength(1);
  expect(history.events[0]).not.toHaveProperty("actorId");
  await expect(
    Reflect.apply(getSeedLotHistory, undefined, [
      { data: { lotId: lot.id, organizationId: "forged" } },
    ]),
  ).rejects.toThrow();
  expect((await getSeedLot({ data: { code: lot.code } })).packets).toHaveLength(1);
  const packet = (await getSeedLot({ data: { code: lot.code } })).packets[0];
  const stockRequest = {
    requestId: randomUUID(),
    packetId: packet.id,
    kind: "receipt" as const,
    amount: "2",
    reason: "RPC opening stock",
  };
  await recordSeedStock({ data: stockRequest });
  const stock = await getSeedStock({ data: { packetId: packet.id } });
  expect(stock.balance).toBe("2");
  expect(stock).not.toHaveProperty("actorId");
  expect(stock).not.toHaveProperty("organizationId");
  const transaction = vi
    .spyOn(store.db, "transaction")
    .mockRejectedValueOnce(new Error("Commit acknowledgment lost"));
  await expect(
    recordSeedStock({ data: { ...stockRequest, requestId: randomUUID() } }),
  ).rejects.toThrow("Seed operation failed. Please retry.");
  transaction.mockRestore();
  await expect(recordSeedStock({ data: { ...stockRequest, amount: "3" } })).resolves.toMatchObject({
    ok: false,
    code: "command_conflict",
  });
  expect(runtime.status).toHaveBeenCalledWith(409);
  const forged = {
    ...stockRequest,
    requestId: randomUUID(),
    actorId: "non-pilot-admin",
    unit: "grams",
  };
  await expect(recordSeedStock({ data: forged })).rejects.toThrow();
  expect((await getSeedStock({ data: { packetId: packet.id } })).balance).toBe("2");
  expect((await getSeedOverview()).lots).toHaveLength(1);
  expect((await getSeedLots({ data: { q: "001" } })).lots.map((row) => row.code)).toEqual([
    lot.code,
  ]);
  expect(await exportSeedLots({ data: { q: "001" } })).toContain(lot.code);
  const forgedFinder = { q: "001", collectionId: randomUUID() };
  await expect(getSeedLots({ data: forgedFinder })).rejects.toThrow();
  await expect(exportSeedLots({ data: forgedFinder })).rejects.toThrow();
  expect(runtime.header).toHaveBeenCalledWith("Cache-Control", "no-store");
  vi.stubEnv("SEEDS_PILOT", "");
  expect(await getSeedsAvailability()).toBe(false);
  await expect(getSeedCollection()).rejects.toThrow("Seeds are unavailable");
  for (const call of [
    () => getSeedLots({ data: {} }),
    () => exportSeedLots({ data: {} }),
    () => getSeedStock({ data: { packetId: packet.id } }),
    () => recordSeedStock({ data: { ...stockRequest, requestId: randomUUID() } }),
    () => getSeedOverview(),
    () => getSeedGenotype({ data: { code: genotype.code } }),
    () => getSeedLot({ data: { code: lot.code } }),
    () => createSeedGenotype({ data: { requestId: randomUUID(), name: "Closed" } }),
    () => createSeedLot({ data: { requestId: randomUUID(), stockUnit: "grams" } }),
  ]) {
    await expect(call()).rejects.toThrow("Seeds are unavailable");
  }
});
it("hides navigation for a configured organization with no collection", async () => {
  session(pilot);
  vi.stubEnv(
    "SEEDS_PILOT",
    JSON.stringify({ organizationId: "does-not-exist", userIds: [pilot.id] }),
  );
  expect(await getSeedsAvailability()).toBe(false);
  await expect(getSeedCollection()).rejects.toThrow("Seeds are unavailable");
});

it("keeps availability failures out of the Equipment shell", async () => {
  runtime.session.mockRejectedValueOnce(new Error("Transient session failure"));
  expect(await getSeedsAvailability()).toBe(false);
});

it("guards every status RPC and refuses client-owned scope, derived lifecycle and forged admin role", async () => {
  vi.stubEnv(
    "SEEDS_PILOT",
    JSON.stringify({
      organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      userIds: [pilot.id],
    }),
  );
  const lotId = randomUUID();
  session(null);
  for (const call of [
    () => getSeedStatusSettings(),
    () => getSeedLotStatuses({ data: { filter: "all" } }),
    () => getSeedLotStatus({ data: { lotId } }),
    () =>
      setSeedLotLifecycle({
        data: {
          requestId: randomUUID(),
          lotId,
          lifecycle: "active",
          reason: "Guard test",
        },
      }),
    () =>
      setSeedLotThreshold({
        data: {
          requestId: randomUUID(),
          lotId,
          threshold: null,
          reason: "Guard test",
        },
      }),
    () =>
      setSeedDefaultThresholds({
        data: {
          requestId: randomUUID(),
          grams: null,
          seeds: null,
          reason: "Guard test",
        },
      }),
  ])
    await expect(call()).rejects.toThrow("Unauthorized");
  session(pilot);
  const lot = await createSeedLot({
    data: { requestId: randomUUID(), stockUnit: "grams" },
  });
  expect(await getSeedLotStatus({ data: { lotId: lot.id } })).toMatchObject({
    lifecycle: "active",
    attention: "unknown",
  });
  await setSeedLotThreshold({
    data: {
      requestId: randomUUID(),
      lotId: lot.id,
      threshold: "0.125",
      reason: "Pilot reserve",
    },
  });
  await setSeedLotLifecycle({
    data: {
      requestId: randomUUID(),
      lotId: lot.id,
      lifecycle: "quarantined",
      reason: "Inspect lot",
    },
  });
  expect(await getSeedLotStatus({ data: { lotId: lot.id } })).toMatchObject({
    threshold: "0.125",
    lifecycle: "quarantined",
    attention: "unknown",
  });
  await expect(
    getSeedLotStatus({
      data: JSON.parse(JSON.stringify({ lotId: lot.id, organizationId: "forged" })),
    }),
  ).rejects.toThrow();
  await expect(
    setSeedLotLifecycle({
      data: JSON.parse(
        JSON.stringify({
          requestId: randomUUID(),
          lotId: lot.id,
          lifecycle: "low",
          reason: "Cannot set a derived status",
        }),
      ),
    }),
  ).rejects.toThrow();
  session({ ...pilot, role: "admin" });
  await expect(
    setSeedDefaultThresholds({
      data: {
        requestId: randomUUID(),
        grams: "2",
        seeds: "2",
        reason: "Forged session role",
      },
    }),
  ).rejects.toThrow("administrator");
  expect(await getSeedStatusSettings()).toMatchObject({
    canEditDefaults: false,
  });
  vi.stubEnv("SEEDS_PILOT", "");
  await expect(getSeedLotStatus({ data: { lotId: lot.id } })).rejects.toThrow(
    "Seeds are unavailable",
  );
});

it("protects every observation RPC with fresh session, terms and pilot authorization", async () => {
  const payload = {
    requestId: crypto.randomUUID(),
    lotId: crypto.randomUUID(),
    definitionVersionId: "germination",
    observedDate: "2026-11-12",
    method: "Test",
    value: { tested: 10, germinated: 8 },
  };
  const calls = [
    () => getSeedObservationTypes(),
    () => getSeedLotObservations({ data: { lotId: payload.lotId } }),
    () =>
      saveSeedObservationType({
        data: {
          requestId: crypto.randomUUID(),
          definition: {
            name: "Mass",
            valueKind: "number",
            unit: "g",
            min: null,
            max: null,
          },
        },
      }),
    () => getSeedSowingObservations({ data: { sowingId: payload.lotId } }),
    () =>
      recordSeedObservation({
        data: { ...payload, lotId: undefined, sowingId: payload.lotId },
      }),
    () => recordSeedObservation({ data: payload }),
  ];
  for (const user of [null, { ...pilot, id: "non-pilot-admin", role: "admin" }]) {
    session(user);
    for (const call of calls) await expect(call()).rejects.toThrow();
  }
  session(pilot);
  vi.stubEnv(
    "SEEDS_PILOT",
    JSON.stringify({
      organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      userIds: [pilot.id],
    }),
  );
  expect(await getSeedObservationTypes()).toEqual([]);
  await store.db.update(s.user).set({ role: "admin" }).where(eq(s.user.id, pilot.id));
  const result = await saveSeedObservationType({
    data: {
      requestId: crypto.randomUUID(),
      definition: {
        name: "Mass",
        valueKind: "number",
        unit: "g",
        min: null,
        max: null,
      },
    },
  });
  expect((await getSeedObservationTypes())[0].typeId).toBe(result.id);
  await store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, pilot.id));
  vi.stubEnv("SEEDS_PILOT", "");
  for (const call of calls) await expect(call()).rejects.toThrow("Seeds are unavailable");
});

it("returns browser observation fields without tenancy or audit actor identifiers", async () => {
  session(pilot);
  vi.stubEnv(
    "SEEDS_PILOT",
    JSON.stringify({
      organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      userIds: [pilot.id],
    }),
  );
  const lot = await createSeedLot({
    data: { requestId: randomUUID(), stockUnit: "seeds" },
  });
  await recordSeedObservation({
    data: {
      requestId: randomUUID(),
      lotId: lot.id,
      definitionVersionId: "germination",
      observedDate: "2026-11-12",
      method: "RPC boundary test",
      value: { tested: 100, germinated: 86 },
    },
  });
  const observations = await getSeedLotObservations({
    data: { lotId: lot.id },
  });
  const types = await getSeedObservationTypes();
  expect(observations).toHaveLength(1);
  expect(types.length).toBeGreaterThan(0);
  function privateKeys(value: unknown): string[] {
    if (Array.isArray(value)) return value.flatMap(privateKeys);
    if (!value || typeof value !== "object") return [];
    return Object.entries(value).flatMap(([key, entry]) => [
      ...(["actorId", "organizationId", "collectionId"].includes(key) ? [key] : []),
      ...privateKeys(entry),
    ]);
  }
  expect(privateKeys({ observations, types })).toEqual([]);
  expect(observations[0].actorName).toBeTruthy();
  expect(Object.keys(observations[0].definition).sort()).toEqual(
    ["id", "name", "valueKind", "unit", "min", "max", "version"].sort(),
  );
});

it("assigns cross genotypes through guarded RPCs with browser fields only", async () => {
  session(null);
  await expect(getSeedCrossGenotypeOptions({ data: { lotId: randomUUID() } })).rejects.toThrow(
    "Unauthorized",
  );
  await expect(
    assignSeedCrossGenotype({
      data: {
        requestId: randomUUID(),
        lotId: randomUUID(),
        selection: { kind: "existing", genotypeId: randomUUID() },
      },
    }),
  ).rejects.toThrow("Unauthorized");
  session(pilot);
  const authorize = seedAuthorization(
    store.db,
    async () => pilot,
    () => process.env,
  );
  const child = await recordCross(store.db, authorize, {
    requestId: randomUUID(),
    maternalLotId: null,
    paternalLotId: null,
    occurredOn: "2026-11-13",
    stockUnit: "seeds",
    amount: null,
  });
  const options = await getSeedCrossGenotypeOptions({
    data: { lotId: child.lotId },
  });
  expect(options.canAssignGenotype).toBe(true);
  const data = {
    requestId: randomUUID(),
    lotId: child.lotId,
    selection: {
      kind: "new" as const,
      genotype: { name: "RPC offspring", aliases: [], sourceReference: null },
    },
  };
  const result = await assignSeedCrossGenotype({ data });
  expect(await assignSeedCrossGenotype({ data })).toEqual(result);
  const history = await getSeedLotHistory({ data: { lotId: child.lotId } });
  function browserFields(value: unknown) {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      expect(["actorId", "organizationId", "collectionId"]).not.toContain(key);
      browserFields(child);
    }
  }
  browserFields({ options, result, history });
  expect(history.events.find((event) => event.id === result.assignmentId)).toMatchObject({
    genotypeAssignment: { name: "RPC offspring", createdGenotype: true },
    actorName: "Fixture",
  });
  await expect(
    Reflect.apply(assignSeedCrossGenotype, undefined, [{ data: { ...data, actorId: "forged" } }]),
  ).rejects.toThrow();
  vi.stubEnv("SEEDS_PILOT", "");
  try {
    await expect(assignSeedCrossGenotype({ data })).rejects.toThrow("Seeds are unavailable");
  } finally {
    vi.stubEnv(
      "SEEDS_PILOT",
      JSON.stringify({
        organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
        userIds: [pilot.id],
      }),
    );
  }
  expect(runtime.header).toHaveBeenCalledWith("Cache-Control", "no-store");
});

it.each([
  { mode: "closed", accessStatus: "approved", allowed: false },
  { mode: "pilot", accessStatus: "approved", allowed: true },
  { mode: "pilot", accessStatus: "pending", allowed: false },
  { mode: "approved", accessStatus: "approved", allowed: true },
  { mode: "approved", accessStatus: "pending", allowed: false },
])(
  "matches Seed read authorization for $mode mode and $accessStatus admission",
  async ({ mode, accessStatus, allowed }) => {
    const saved = process.env.SEEDS_PILOT;
    vi.stubEnv(
      "SEEDS_PILOT",
      JSON.stringify({
        mode,
        ...(mode === "closed" ? {} : { organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45" }),
        ...(mode === "pilot" ? { userIds: [pilot.id] } : {}),
      }),
    );
    session({ ...pilot, accessStatus });
    try {
      expect(await getSeedsAvailability()).toBe(allowed);
      if (allowed) await expect(getSeedCollection()).resolves.toHaveProperty("name");
      else await expect(getSeedCollection()).rejects.toThrow();
    } finally {
      vi.stubEnv("SEEDS_PILOT", saved);
    }
  },
);
