import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as s from "../../../db/schema.ts";
import { testDatabase } from "../../../testing/database.ts";
import { TERMS_VERSION } from "../../identity/core/models/terms-version.ts";
import { minimalMetadataFields } from "../core/models/metadata.ts";

const runtime = vi.hoisted(() => ({
  database: vi.fn(),
  session: vi.fn(),
  header: vi.fn(),
  methods: [] as string[],
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: ({ method }: { method: string }) => {
    runtime.methods.push(method);
    let validate: ((raw: unknown) => unknown) | undefined;
    const builder = {
      validator: (fn: typeof validate) => {
        validate = fn;
        return builder;
      },
      handler:
        (fn: (context: { data: unknown }) => unknown) => async (options?: { data: unknown }) =>
          fn({ data: validate?.(options?.data) }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: () => new Headers(),
  getCookie: () => undefined,
  setResponseHeader: runtime.header,
}));
vi.mock("../../../db/client.server.ts", () => ({ database: runtime.database }));
vi.mock("../../identity/infrastructure/better-auth/auth.server.ts", () => ({
  auth: () => ({ api: { getSession: runtime.session } }),
}));

import {
  getSeedMetadataHistory,
  getSeedMetadataPreview,
  prepareSeedMetadata,
} from "./seeds-metadata.functions.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const user = {
  id: "metadata-rpc-pilot",
  name: "Pilot",
  email: "metadata-rpc@example.test",
  accessStatus: "approved",
  role: "user",
};
let trialId: string;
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
      userIds: [user.id],
    }),
  );
  await store.db.insert(s.user).values(user);
  const [collection] = await store.db.select().from(s.seedCollections);
  const [trial] = await store.db
    .insert(s.seedTrials)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: user.id,
      code: "T-001",
      name: "Test trial",
      season: "Autumn",
      site: "Greenhouse",
    })
    .returning();
  trialId = trial.id;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await store?.dispose();
});
it("enforces session and current terms at all three direct RPC boundaries", async () => {
  runtime.session.mockResolvedValue(null);
  for (const call of [
    () => getSeedMetadataPreview({ data: { trialId } }),
    () => getSeedMetadataHistory({ data: { trialId } }),
    () =>
      prepareSeedMetadata({
        data: {
          trialId,
          requestId: randomUUID(),
          fields: minimalMetadataFields,
        },
      }),
  ])
    await expect(call()).rejects.toThrow("Unauthorized");
  runtime.session.mockResolvedValue({ user, session: { id: "fixture" } });
  await expect(getSeedMetadataPreview({ data: { trialId } })).rejects.toThrow(
    "Accept the current terms",
  );
  await store.db.insert(s.termsAcceptances).values({ userId: user.id, version: TERMS_VERSION });
  expect(await getSeedMetadataPreview({ data: { trialId } })).toEqual({
    rows: [],
    excluded: [],
  });
  expect(await getSeedMetadataHistory({ data: { trialId } })).toEqual({
    rows: [],
    nextCursor: null,
  });
  expect(runtime.header).toHaveBeenCalledWith("Cache-Control", "no-store");
});
it("refuses a closed Seed gate even for a signed-in administrator and accepts no tenant override", async () => {
  vi.stubEnv("SEEDS_PILOT", "");
  runtime.session.mockResolvedValue({
    user: { ...user, role: "admin" },
    session: { id: "fixture" },
  });
  await expect(getSeedMetadataHistory({ data: { trialId } })).rejects.toThrow();
  await expect(
    prepareSeedMetadata({
      data: { trialId, requestId: randomUUID(), fields: minimalMetadataFields },
    }),
  ).rejects.toThrow();
  expect(runtime.methods).toContain("POST");
});
