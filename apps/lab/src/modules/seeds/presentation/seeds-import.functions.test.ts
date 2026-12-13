import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as s from "../../../db/schema.ts";
import { testDatabase } from "../../../testing/database.ts";
import { TERMS_VERSION } from "../../identity/core/models/terms-version.ts";

const runtime = vi.hoisted(() => ({
  database: vi.fn(),
  session: vi.fn(),
  header: vi.fn(),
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
}));
vi.mock("../../identity/infrastructure/better-auth/auth.server.ts", () => ({
  auth: () => ({ api: { getSession: runtime.session } }),
}));
vi.mock("../../../db/client.server.ts", () => ({ database: runtime.database }));

import { randomUUID } from "node:crypto";

import { seedImportColumns, seedImportTemplate } from "../core/models/import.ts";
import { commitSeedImport, previewSeedImport } from "./seeds-import.functions.ts";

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

it("guards both import RPCs, returns the complete preview, binds server scope and records no-store", async () => {
  const fields = {
    lot_code: "RPC-001",
    packet_code: "RPC-P-001",
    unit: "seeds",
    opening_amount: "0",
  };
  const text =
    seedImportTemplate +
    seedImportColumns.map((k) => JSON.stringify(Reflect.get(fields, k) ?? "")).join(",") +
    "\n";
  const blank = { text, requestId: randomUUID(), previewHash: "0".repeat(64) };
  for (const actor of [
    null,
    { ...pilot, accessStatus: "pending" },
    { ...pilot, id: "non-pilot-admin", role: "admin" },
  ]) {
    session(actor);
    await expect(previewSeedImport({ data: { text } })).rejects.toThrow();
    await expect(commitSeedImport({ data: blank })).rejects.toThrow();
  }
  session(pilot);
  await expect(previewSeedImport({ data: { text } })).rejects.toThrow("Accept the current terms");
  await store.db.insert(s.termsAcceptances).values({ userId: pilot.id, version: TERMS_VERSION });
  const preview = await previewSeedImport({ data: { text } });
  expect(preview).toMatchObject({
    alreadyImported: false,
    errors: [],
    rows: [
      {
        state: "new",
        row: 4,
        cells: { lot_code: "RPC-001", opening_amount: "0" },
      },
    ],
  });
  const forged = {
    ...blank,
    previewHash: preview.previewHash,
    actorId: "non-pilot-admin",
    organizationId: "forged",
  };
  await expect(commitSeedImport({ data: forged })).rejects.toThrow();
  expect(
    (
      await commitSeedImport({
        data: { ...blank, previewHash: preview.previewHash },
      })
    ).newLots,
  ).toBe(1);
  const [fact] = await store.db.select().from(s.seedImports);
  expect(fact).toMatchObject({
    actorId: pilot.id,
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
  });
  expect(runtime.header).toHaveBeenCalledWith("Cache-Control", "no-store");
  vi.stubEnv("SEEDS_PILOT", "");
  await expect(previewSeedImport({ data: { text } })).rejects.toThrow();
  await expect(
    commitSeedImport({ data: { ...blank, previewHash: preview.previewHash } }),
  ).rejects.toThrow();
});
