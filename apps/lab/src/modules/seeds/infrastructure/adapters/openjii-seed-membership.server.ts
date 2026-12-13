import { and, eq, gt } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import {
  configuredAuthProviders,
  openjiiConfig,
} from "../../../identity/core/rules/auth-config.server.ts";
import {
  checkOpenjiiOrganizationRole,
  checkOpenjiiSession,
} from "../../../identity/infrastructure/adapters/openjii-session.server.ts";
import {
  currentIdentity,
  recognizedIdentities,
} from "../../../identity/infrastructure/repositories/admission.repository.server.ts";
import type { SeedMembershipProof, SeedOrganizationGrant } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";

const proofBrand = Symbol("seed-membership");
export const seedProofLifetime = 5 * 60 * 1000;
export interface SeedSessionPrincipal {
  user: { id: string };
  session: { id: string };
}

// No persisted role cache or outage grace: both upstream calls run per request,
// with the same exact token cookie, outside the domain transaction.
export async function proveSeedMembership(
  environment: Record<string, string | undefined>,
  headers: Headers,
  organizationId: string,
  subject: string,
): Promise<SeedMembershipProof> {
  if (!configuredAuthProviders(environment).includes("openjii"))
    throw new SeedError("Seeds are unavailable");
  const checkedAt = Date.now();
  const config = openjiiConfig(environment);
  const session = await checkOpenjiiSession(config, headers);
  if (session.status === "unavailable")
    throw new SeedError("openJII is unavailable. Please retry Seeds");
  if (session.status !== "valid" || session.user.id !== subject)
    throw new SeedError("Sign in to your connected openJII account to use Seeds");
  const membership = await checkOpenjiiOrganizationRole(config, headers, organizationId);
  if (membership.status === "unavailable")
    throw new SeedError("openJII is unavailable. Please retry Seeds");
  if (membership.status !== "member")
    throw new SeedError("Seeds requires current JII organization membership");
  return Object.freeze({
    [proofBrand]: true as const,
    organizationId,
    subject,
    role: membership.role,
    checkedAt,
  }) as unknown as SeedMembershipProof;
}

export async function seedOrganizationGrant(
  db: Database,
  environment: Record<string, string | undefined>,
  headers: Headers,
  principal: SeedSessionPrincipal,
  organizationId: string,
): Promise<SeedOrganizationGrant> {
  const accounts = await recognizedIdentities(db, principal.user);
  const account = accounts?.find((row) => row.providerId === "openjii");
  if (!account) throw new SeedError("Connect your openJII account to use Seeds");
  if (!(await currentIdentity(db, environment, principal.user, principal.session)))
    throw new SeedError("Unauthorized");
  const proof = await proveSeedMembership(environment, headers, organizationId, account.accountId);
  const grant = Object.freeze({
    proof,
    userId: principal.user.id,
    sessionId: principal.session.id,
    accountId: account.id,
  });
  await recheckSeedOrganizationGrant(db, environment, grant);
  return grant;
}

// The write recheck uses only tx-bound local reads. A queued command cannot use
// a proof older than five minutes, a removed identity, or a revoked Lab session.
export async function recheckSeedOrganizationGrant(
  db: Database | Transaction,
  environment: Record<string, string | undefined>,
  grant: SeedOrganizationGrant,
) {
  if (
    !(grant.proof as SeedMembershipProof & { [proofBrand]: true })[proofBrand] ||
    Date.now() - grant.proof.checkedAt >= seedProofLifetime ||
    Date.now() < grant.proof.checkedAt
  )
    throw new SeedError("Seed access expired. Please retry Seeds");
  const [user] = await db.select().from(s.user).where(eq(s.user.id, grant.userId));
  const [session] = await db
    .select()
    .from(s.session)
    .where(
      and(
        eq(s.session.id, grant.sessionId),
        eq(s.session.userId, grant.userId),
        gt(s.session.expiresAt, new Date()),
      ),
    );
  if (!user || user.banned || !session || !(await currentIdentity(db, environment, user, session)))
    throw new SeedError("Unauthorized");
  const accounts = await recognizedIdentities(db, user);
  if (
    !accounts?.some(
      (account) =>
        account.id === grant.accountId &&
        account.providerId === "openjii" &&
        account.accountId === grant.proof.subject,
    )
  )
    throw new SeedError("Unauthorized");
  // Load the published-terms adapter only when checking an organization grant.
  // Offline fixture/stock callers can import the pilot boundary outside Vite.
  const { requireTerms } =
    await import("../../../identity/infrastructure/repositories/terms.repository.server.ts");
  await requireTerms(db, user.id, environment);
}
