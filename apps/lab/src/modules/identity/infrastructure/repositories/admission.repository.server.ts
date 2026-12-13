import { and, eq, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";

import type { Database } from "../../../../db/client.server.ts";
import {
  accountClosures,
  accountConnections,
  account as accountTable,
  retiredSignInIdentities,
  session as sessionTable,
  user as userTable,
} from "../../../../db/schema.ts";
import {
  configuredAuthProviders,
  providersForDelivery,
} from "../../core/rules/auth-config.server.ts";
import type { LoginProvider } from "../../core/rules/auth-config.server.ts";

export function providerIdentityFingerprint(provider: string, subject: string) {
  return createHash("sha256")
    .update(JSON.stringify([provider, subject]))
    .digest("hex");
}
export async function isRetiredProviderIdentity(
  db: Pick<Database, "select">,
  provider: string,
  subject: string,
) {
  const [retired] = await db
    .select({ fingerprint: retiredSignInIdentities.fingerprint })
    .from(retiredSignInIdentities)
    .where(eq(retiredSignInIdentities.fingerprint, providerIdentityFingerprint(provider, subject)));
  return !!retired;
}
// Identity permits access-request self-service. Membership permits private data and delivery.
export async function recognizedIdentities(db: Pick<Database, "select">, user: { id: string }) {
  const [closed] = await db
    .select()
    .from(accountClosures)
    .where(eq(accountClosures.userId, user.id));
  if (closed) return null;
  const accounts = await db.select().from(accountTable).where(eq(accountTable.userId, user.id));
  if (accounts.some((account) => !["github", "openjii"].includes(account.providerId))) return null;

  if (accounts.length) {
    const retired = await db
      .select({ id: retiredSignInIdentities.fingerprint })
      .from(retiredSignInIdentities)
      .where(
        inArray(
          retiredSignInIdentities.fingerprint,
          accounts.map((account) =>
            providerIdentityFingerprint(account.providerId, account.accountId),
          ),
        ),
      );
    if (retired.length) return null;
  }
  if (accounts.length === 1) return accounts;
  if (accounts.length !== 2) return null;
  const github = accounts.find((account) => account.providerId === "github");
  const openjii = accounts.find((account) => account.providerId === "openjii");
  if (!github || !openjii) return null;
  const [connection] = await db
    .select()
    .from(accountConnections)
    .where(eq(accountConnections.userId, user.id));
  return connection?.githubAccountId === github.id && connection.openjiiAccountId === openjii.id
    ? accounts
    : null;
}
export async function currentIdentity(
  db: Pick<Database, "select">,
  environment: Record<string, string | undefined>,
  user: { id: string },
  session?: { id: string },
) {
  const accounts = await recognizedIdentities(db, user);
  if (!accounts) return null;
  const providers = configuredAuthProviders(environment);
  let identity = accounts.length === 1 ? accounts[0] : undefined;
  if (session) {
    const [saved] = await db
      .select({ accountId: sessionTable.authAccountId })
      .from(sessionTable)
      .where(and(eq(sessionTable.id, session.id), eq(sessionTable.userId, user.id)));
    if (!saved) return null;
    if (saved.accountId) identity = accounts.find((account) => account.id === saved.accountId);
    // Unbound legacy sessions can only use their original unambiguous single account.
    else if (accounts.length !== 1) return null;
  }
  return identity && providers.includes(identity.providerId as "github" | "openjii")
    ? identity
    : null;
}
export async function hasCurrentIdentity(
  db: Pick<Database, "select">,
  environment: Record<string, string | undefined>,
  user: { id: string },
) {
  return hasEnabledAccount(db, configuredAuthProviders(environment), user);
}

async function hasEnabledAccount(
  db: Pick<Database, "select">,
  providers: LoginProvider[],
  user: { id: string },
) {
  const accounts = await recognizedIdentities(db, user);
  return !!accounts?.some((account) => providers.some((id) => id === account.providerId));
}

export async function hasCurrentAdmission(
  db: Pick<Database, "select">,
  environment: Record<string, string | undefined>,
  user: { id: string },
) {
  const [current] = await db.select().from(userTable).where(eq(userTable.id, user.id));
  return (
    !!current &&
    !current.banned &&
    current.accessStatus === "approved" &&
    (await hasEnabledAccount(db, providersForDelivery(environment), current))
  );
}

// Reject a closed provider identity before OAuth account-token updates occur.
export async function isClosedProviderIdentity(
  db: Pick<Database, "select">,
  providerId: string,
  subject: string,
) {
  const rows = await db
    .select({
      provider: accountTable.providerId,
      subject: accountTable.accountId,
    })
    .from(accountTable)
    .innerJoin(accountClosures, eq(accountClosures.userId, accountTable.userId));
  return rows.some((row) => row.provider === providerId && row.subject === subject);
}
