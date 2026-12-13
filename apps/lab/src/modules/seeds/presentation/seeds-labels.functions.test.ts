import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as s from "../../../db/schema.ts";
import { testDatabase } from "../../../testing/database.ts";
import { TERMS_VERSION } from "../../identity/core/models/terms-version.ts";
import { registerLot } from "../application/use-cases/register-lot/register-lot.server.ts";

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

import { seedAuthorization } from "../application/services/seed-authorization.server.ts";
import {
  downloadSeedLabelList,
  downloadSeedLabelSheet,
  getSeedLabelPacketIds,
  getSeedLabelPreview,
  resolveSeedLabel,
} from "./seeds-labels.functions.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const actor = {
  id: "label-rpc-member",
  accessStatus: "approved",
  role: "user",
};
const environment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
    userIds: [actor.id],
  }),
};
function session(value: typeof actor | null) {
  runtime.session.mockResolvedValue(
    value ? { user: value, session: { id: "label-fixture" } } : null,
  );
}
beforeAll(async () => {
  store = await testDatabase(3, true);
  runtime.database.mockReturnValue(store);
  vi.stubEnv("AUTH_PROVIDERS", "github");
  vi.stubEnv("AUTH_GITHUB_CLIENT_ID", "fixture");
  vi.stubEnv("AUTH_GITHUB_CLIENT_SECRET", "fixture");
  vi.stubEnv("SEEDS_PILOT", environment.SEEDS_PILOT);
  await store.db.insert(s.user).values({
    id: actor.id,
    name: "Label member",
    email: "label@example.invalid",
    accessStatus: "approved",
  });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await store?.dispose();
});
it("freshly guards selection, preview, both downloads and resolution against direct calls", async () => {
  const lot = await registerLot(
    store.db,
    seedAuthorization(
      store.db,
      async () => actor,
      () => environment,
    ),
    {
      requestId: randomUUID(),
      stockUnit: "seeds",
    },
  );
  const source = { kind: "packets" as const, packetIds: [lot.packetId] };
  const [packet] = await store.db.select().from(s.seedPackets);
  const calls = [
    () => getSeedLabelPacketIds({ data: source }),
    () => getSeedLabelPreview({ data: source }),
    () => downloadSeedLabelSheet({ data: source }),
    () => downloadSeedLabelList({ data: source }),
    () => resolveSeedLabel({ data: { code: packet.labelCode } }),
  ];
  for (const value of [
    null,
    { ...actor, accessStatus: "pending" },
    { ...actor, id: "foreign-admin", role: "admin" },
  ]) {
    session(value);
    for (const call of calls) await expect(call()).rejects.toThrow();
  }
  session(actor);
  for (const call of calls) await expect(call()).rejects.toThrow("Accept the current terms");
  await store.db.insert(s.termsAcceptances).values({ userId: actor.id, version: TERMS_VERSION });
  expect(await getSeedLabelPacketIds({ data: source })).toEqual([lot.packetId]);
  expect((await getSeedLabelPreview({ data: source }))[0].packetId).toBe(lot.packetId);
  expect(await downloadSeedLabelSheet({ data: source })).toContain("<svg");
  expect(await downloadSeedLabelList({ data: source })).toContain(packet.labelCode);
  expect(await resolveSeedLabel({ data: { code: packet.labelCode } })).toEqual({
    lotCode: lot.code,
    packetId: lot.packetId,
  });
  const forged = { ...source, collectionId: randomUUID() };
  await expect(getSeedLabelPreview({ data: forged })).rejects.toThrow();
  expect(runtime.header).toHaveBeenCalledWith("Cache-Control", "no-store");
  vi.stubEnv("SEEDS_PILOT", "");
  for (const call of calls) await expect(call()).rejects.toThrow();
});
