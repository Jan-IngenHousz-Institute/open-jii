import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import { seedCollections, user } from "../../../../db/schema.ts";
import type {
  SeedEnvironment,
  SeedOrganizationGrant,
  SeedPrincipal,
  SeedScope,
} from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { seedGate } from "../../core/rules/seeds-release-setting.server.ts";
import { recheckSeedOrganizationGrant } from "../../infrastructure/adapters/openjii-seed-membership.server.ts";

const scopeBrand = Symbol("seed-access");
export const JII_SEED_ORGANIZATION = "1beb5413-3b39-4d16-81b9-87ea686dfb45";

// Preserve the original pilot helper for feature services and fixtures.
export function seedPilot(env: SeedEnvironment) {
  const gate = seedGate(env);
  return gate.mode === "pilot"
    ? { organizationId: gate.organizationId, userIds: gate.userIds }
    : null;
}
export function seedPilotAllows(env: SeedEnvironment, principal: SeedPrincipal | null) {
  const pilot = seedPilot(env);
  return !!(
    // oxlint-disable-next-line typescript/prefer-optional-chain -- Require both a configured pilot and a signed-in principal before checking membership.
    pilot &&
    principal &&
    principal.accessStatus === "approved" &&
    !principal.banned &&
    pilot.userIds.includes(principal.id)
  );
}
export async function requireSeedScope(
  db: Database | Transaction,
  env: SeedEnvironment,
  principal: SeedPrincipal | null,
  organizationGrant?: SeedOrganizationGrant,
): Promise<SeedScope> {
  const gate = seedGate(env);
  if (gate.mode === "closed" || !principal || principal.banned)
    throw new SeedError("Seeds are unavailable");
  if (gate.mode === "pilot") {
    if (!seedPilotAllows(env, principal)) throw new SeedError("Seeds are unavailable");
  } else if (gate.mode === "approved") {
    if (principal.accessStatus !== "approved") throw new SeedError("Seeds are unavailable");
  } else {
    if (
      !organizationGrant ||
      organizationGrant.userId !== principal.id ||
      organizationGrant.proof.organizationId !== gate.organizationId
    )
      throw new SeedError("Seeds are unavailable");
    await recheckSeedOrganizationGrant(db, env, organizationGrant);
  }
  const [collection] = await db
    .select()
    .from(seedCollections)
    .where(eq(seedCollections.organizationId, gate.organizationId));
  if (!collection) throw new SeedError("Seeds are unavailable");
  return Object.freeze({
    [scopeBrand]: true as const,
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: principal.id,
    ...(gate.mode === "organization" ? { organizationGrant } : {}),
  }) as unknown as SeedScope;
}

export interface SeedAuthorization {
  read: () => Promise<SeedScope>;
  recheck: (tx: Transaction, prior: SeedScope) => Promise<SeedScope>;
}
export function seedAuthorization(
  db: Database,
  principal: () => Promise<SeedPrincipal | null>,
  environment: () => SeedEnvironment,
  organization?: (organizationId: string) => Promise<SeedOrganizationGrant>,
): SeedAuthorization {
  return {
    read: async () => {
      const env = environment();
      const gate = seedGate(env);
      if (gate.mode === "closed") throw new SeedError("Seeds are unavailable");
      const current = await principal();
      const grant =
        gate.mode === "organization" && current
          ? await organization?.(gate.organizationId)
          : undefined;
      return requireSeedScope(db, env, current, grant);
    },
    recheck: async (tx, prior) => {
      // Never re-enter Better Auth or the app pool while holding the domain lock.
      const current = await requireSeedScope(
        tx,
        environment(),
        {
          id: prior.actorId,
          accessStatus: "approved",
        },
        prior.organizationGrant,
      );
      if (
        current.organizationId !== prior.organizationId ||
        current.collectionId !== prior.collectionId ||
        !!current.organizationGrant !== !!prior.organizationGrant
      )
        throw new SeedError("Seeds are unavailable");
      return current;
    },
  };
}

// Call inside seedWrite for settings mutations. Organization roles come only
// from the request's upstream proof; Equipment admin never bypasses that role.
export async function canManageSeedCollection(db: Database | Transaction, scope: SeedScope) {
  if (scope.organizationGrant) {
    return ["owner", "admin"].includes(scope.organizationGrant.proof.role);
  }
  const [actor] = await db.select().from(user).where(eq(user.id, scope.actorId));
  return !!(
    actor &&
    !actor.banned &&
    actor.accessStatus === "approved" &&
    actor.role?.split(",").includes("admin")
  );
}
export async function requireSeedManager(db: Database | Transaction, scope: SeedScope) {
  if (!(await canManageSeedCollection(db, scope)))
    throw new SeedError("Seed collection administrator access is required");
}
