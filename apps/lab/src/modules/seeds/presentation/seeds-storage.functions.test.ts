import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as s from "../../../db/schema.ts";
import { testDatabase } from "../../../testing/database.ts";
import { TERMS_VERSION } from "../../identity/core/models/terms-version.ts";

const runtime = vi.hoisted(() => ({
  database: vi.fn(),
  session: vi.fn(),
  status: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: () => {
    let schema: { parse: (value: unknown) => unknown } | undefined;
    const builder = {
      validator: (value: typeof schema) => {
        schema = value;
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
  setResponseHeader: vi.fn(),
  setResponseStatus: runtime.status,
}));
vi.mock("../../identity/infrastructure/better-auth/auth.server.ts", () => ({
  auth: () => ({ api: { getSession: runtime.session } }),
}));
vi.mock("../../../db/client.server.ts", () => ({ database: runtime.database }));

import {
  createSeedPlace,
  getSeedPacketStorage,
  getSeedStorage,
  moveSeedPacket,
  removeSeedPlace,
} from "./seeds-storage.functions.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const actor = {
  id: "storage-rpc-member",
  accessStatus: "approved",
  role: "user",
};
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
      userIds: [actor.id],
    }),
  );
  await store.db
    .insert(s.user)
    .values({ ...actor, name: "Member", email: "storage-rpc@example.test" });
  await store.db.insert(s.termsAcceptances).values({ userId: actor.id, version: TERMS_VERSION });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await store?.dispose();
});
it("guards every storage endpoint and rejects forged authorization fields", async () => {
  runtime.session.mockResolvedValue(null);
  const place = {
    requestId: randomUUID(),
    name: "Room",
    kind: "room" as const,
    parentId: null,
  };
  for (const call of [
    () => getSeedStorage(),
    () => getSeedPacketStorage({ data: { packetId: randomUUID() } }),
    () => createSeedPlace({ data: place }),
    () =>
      removeSeedPlace({
        data: { requestId: randomUUID(), placeId: randomUUID() },
      }),
    () =>
      moveSeedPacket({
        data: {
          requestId: randomUUID(),
          packetId: randomUUID(),
          toPlaceId: null,
          reason: "Move",
        },
      }),
  ])
    await expect(call()).rejects.toThrow("Unauthorized");
  runtime.session.mockResolvedValue({
    user: actor,
    session: { id: "fixture" },
  });
  const forged = { ...place, actorId: "forged", collectionId: randomUUID() };
  await expect(createSeedPlace({ data: forged })).rejects.toThrow();
  const result = await createSeedPlace({ data: place });
  expect(result.ok).toBe(true);
  expect((await getSeedStorage()).places).toHaveLength(1);
  expect((await getSeedStorage()).places[0]).not.toHaveProperty("actorId");
  expect((await getSeedStorage()).places[0]).not.toHaveProperty("organizationId");
  await expect(createSeedPlace({ data: { ...place, name: "Changed" } })).resolves.toMatchObject({
    ok: false,
    code: "command_conflict",
  });
  expect(runtime.status).toHaveBeenCalledWith(409);
  const failure = vi
    .spyOn(store.db, "transaction")
    .mockRejectedValueOnce(new Error("Lost commit acknowledgment"));
  await expect(
    createSeedPlace({
      data: { ...place, requestId: randomUUID(), name: "Uncertain" },
    }),
  ).rejects.toThrow("Seed operation failed");
  failure.mockRestore();
  vi.stubEnv("SEEDS_PILOT", "");
  await expect(getSeedStorage()).rejects.toThrow("Seeds are unavailable");
});
