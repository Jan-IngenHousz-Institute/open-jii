import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";
import { createHash } from "node:crypto";

import { hostedLabelOrigin } from "../../../common/http/label-origin.ts";
import { database } from "../../../db/client.server.ts";
import { requireTerms } from "../../identity/infrastructure/repositories/terms.repository.server.ts";
import { ensureSession, getSession } from "../../identity/presentation/auth.functions.ts";
import { seedAuthorization } from "../application/services/seed-authorization.server.ts";
import { getCollectionRecord } from "../application/use-cases/get-collection-record/get-collection-record.server.ts";
import { seedGate } from "../core/rules/seeds-release-setting.server.ts";
import { seedOrganizationGrant } from "../infrastructure/adapters/openjii-seed-membership.server.ts";

// Do not accept organization, actor or collection ids from an RPC payload.
export const requestSeedAuthorization = createServerOnlyFn(() => {
  async function loadCurrent() {
    setResponseHeader("Cache-Control", "no-store");
    if (seedGate(process.env).mode !== "organization") return ensureSession();
    const session = await getSession();
    if (!session) throw new Error("Unauthorized");
    await requireTerms(database().db, session.user.id);
    return session;
  }
  let principal: ReturnType<typeof loadCurrent> | undefined;
  function current() {
    principal ??= loadCurrent();
    return principal;
  }
  return seedAuthorization(
    database().db,
    async () => (await current()).user,
    () => process.env,
    async (organizationId) =>
      seedOrganizationGrant(
        database().db,
        process.env,
        getRequestHeaders(),
        await current(),
        organizationId,
      ),
  );
});
export const getSeedsAvailability = createServerFn({ method: "GET" }).handler(async () => {
  setResponseHeader("Cache-Control", "no-store");
  try {
    await requestSeedAuthorization().read();
    return true;
  } catch {
    return false;
  }
});
export const getSeedCollection = createServerFn({ method: "GET" }).handler(async () => {
  const authorization = requestSeedAuthorization();
  const scope = await authorization.read();
  const row = await getCollectionRecord(database().db, {
    ...authorization,
    read: async () => scope,
  });
  return {
    name: row.name,
    labelOrigin: hostedLabelOrigin(process.env),
    defaultLowGrams: row.defaultLowGrams,
    defaultLowSeeds: row.defaultLowSeeds,
    // Cache partition only: stable per member/collection, never authorization.
    cacheKey: createHash("sha256")
      .update(JSON.stringify([scope.actorId, scope.collectionId]))
      .digest("hex"),
  };
});
