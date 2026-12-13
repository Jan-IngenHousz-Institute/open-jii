import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { APIError, createAuthEndpoint, getSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { and, eq, gt } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

import { domainTransaction } from "../../../../common/transaction.server.ts";
import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedMembershipProof } from "../../../seeds/core/models/seed-access.ts";
import { SeedError } from "../../../seeds/core/models/seed-error.ts";
import { seedGate } from "../../../seeds/core/rules/seeds-release-setting.server.ts";
import {
  proveSeedMembership,
  seedProofLifetime,
} from "../../../seeds/infrastructure/adapters/openjii-seed-membership.server.ts";
import { configuredAuthProviders, openjiiConfig } from "../../core/rules/auth-config.server.ts";
import { isAdministrator } from "../../core/rules/auth-policy.ts";
import { checkOpenjiiSession } from "../adapters/openjii-session.server.ts";
import {
  currentIdentity,
  isClosedProviderIdentity,
  providerIdentityFingerprint,
  recognizedIdentities,
} from "../repositories/admission.repository.server.ts";
import { requireTerms } from "../repositories/terms.repository.server.ts";
import { holdsAdministration, proveAdministration } from "./admin-membership.server.ts";

const invalid = () =>
  new APIError("CONFLICT", {
    message:
      "The account connection could not be completed. Start again or contact an administrator.",
  });
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
async function safely<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof APIError) throw error;
    console.error("account_connection_failed");
    throw new APIError("INTERNAL_SERVER_ERROR", {
      message: "Account connection failed. Please retry.",
    });
  }
}
type AdapterTransaction = <T>(tx: Transaction, work: () => Promise<T>) => Promise<T>;
export function openjiiConnect(
  db: Database,
  environment: Record<string, string | undefined>,
  withTransaction: AdapterTransaction,
) {
  async function principal(context: GenericEndpointContext) {
    context.setHeader("Cache-Control", "no-store");
    if (!configuredAuthProviders(environment).includes("openjii"))
      throw new APIError("NOT_FOUND", {
        message: "openJII connection is disabled",
      });
    if (context.headers?.get("origin") !== new URL(environment.BETTER_AUTH_URL ?? "").origin)
      throw new APIError("FORBIDDEN", {
        message: "Connection must start on Lab",
      });
    const current = await getSessionFromCtx(context);
    if (!current) throw new APIError("UNAUTHORIZED", { message: "Sign in to Lab first" });
    return current;
  }
  async function live(context: GenericEndpointContext) {
    const checked = await checkOpenjiiSession(
      openjiiConfig(environment),
      context.headers ?? new Headers(),
    );
    if (checked.status === "unavailable")
      throw new APIError("BAD_GATEWAY", {
        message: "openJII is unavailable. Please retry later.",
      });
    if (checked.status !== "valid")
      throw new APIError("UNAUTHORIZED", {
        message: "Sign in to openJII in this browser, then return and try again.",
      });
    return checked.user;
  }
  async function lockedPrincipal(
    tx: Transaction,
    current: { user: { id: string }; session: { id: string } },
    proof?: SeedMembershipProof,
  ) {
    const [user] = await tx
      .select()
      .from(s.user)
      .where(eq(s.user.id, current.user.id))
      .for("update");
    const [session] = await tx
      .select()
      .from(s.session)
      .where(
        and(
          eq(s.session.id, current.session.id),
          eq(s.session.userId, current.user.id),
          gt(s.session.expiresAt, new Date()),
        ),
      );
    const identity = await currentIdentity(tx, environment, current.user, current.session);
    const gate = seedGate(environment);
    const organizationAccess =
      gate.mode === "organization" &&
      proof &&
      proof.organizationId === gate.organizationId &&
      Date.now() >= proof.checkedAt &&
      Date.now() - proof.checkedAt < seedProofLifetime;
    if (
      !user ||
      user.banned ||
      (user.accessStatus !== "approved" && !organizationAccess) ||
      !session ||
      identity?.providerId !== "github"
    )
      throw invalid();
    await requireTerms(tx, user.id, environment);
    const accounts = await tx.select().from(s.account).where(eq(s.account.userId, user.id));
    if (accounts.length !== 1) throw invalid();
    return { user, identity };
  }
  async function connectionProof(
    context: GenericEndpointContext,
    current: { user: { id: string; accessStatus?: unknown } },
    subject: string,
  ) {
    const gate = seedGate(environment);
    if (current.user.accessStatus === "approved" || gate.mode !== "organization") return undefined;
    try {
      return await proveSeedMembership(
        environment,
        context.headers ?? new Headers(),
        gate.organizationId,
        subject,
      );
    } catch (error) {
      if (!(error instanceof SeedError)) throw error;
      throw new APIError(
        error.message.startsWith("openJII is unavailable") ? "BAD_GATEWAY" : "FORBIDDEN",
        { message: error.message },
      );
    }
  }
  return {
    id: "openjii-connect",
    endpoints: {
      removeGithubSignIn: createAuthEndpoint(
        "/admin/remove-github-sign-in",
        {
          method: "POST",
          requireHeaders: true,
          body: z.object({
            userId: z.string().min(1).max(200),
            reason: z.string().trim().min(1).max(2000),
          }),
        },
        async (context) =>
          safely(async () => {
            const current = await principal(context);
            const membership = isAdministrator(current.user.role)
              ? await proveAdministration(
                  db,
                  environment,
                  context.headers ?? new Headers(),
                  current,
                )
              : undefined;
            await domainTransaction(db, (tx) =>
              withTransaction(tx, async () => {
                const [actor] = await tx
                  .select()
                  .from(s.user)
                  .where(eq(s.user.id, current.user.id))
                  .for("update");
                const [session] = await tx
                  .select()
                  .from(s.session)
                  .where(
                    and(
                      eq(s.session.id, current.session.id),
                      eq(s.session.userId, current.user.id),
                      gt(s.session.expiresAt, new Date()),
                    ),
                  );
                if (
                  !actor ||
                  actor.banned ||
                  actor.accessStatus !== "approved" ||
                  !actor.role?.split(",").includes("admin") ||
                  !session ||
                  !(await currentIdentity(tx, environment, actor, session))
                )
                  throw new APIError("FORBIDDEN", {
                    message: "Administrator access is required",
                  });
                await requireTerms(tx, actor.id, environment);
                if (
                  !(await holdsAdministration(
                    tx,
                    environment,
                    membership?.status === "proved" ? membership.proof : undefined,
                    actor,
                    session,
                  ))
                )
                  throw new APIError("FORBIDDEN", {
                    message:
                      membership?.status === "refused"
                        ? membership.message
                        : "Administrator access is required",
                  });
                if (actor.id === context.body.userId)
                  throw new APIError("FORBIDDEN", {
                    message: "Another administrator must remove your GitHub sign-in",
                  });
                const accounts = await recognizedIdentities(tx, {
                  id: context.body.userId,
                });
                if (accounts?.length !== 2) throw invalid();

                const [target] = await tx
                  .select()
                  .from(s.user)
                  .where(eq(s.user.id, context.body.userId));
                if (!target) throw invalid();
                const github = accounts.find((account) => account.providerId === "github");
                if (!github) throw invalid();

                await tx
                  .insert(s.retiredSignInIdentities)
                  .values({
                    fingerprint: providerIdentityFingerprint("github", github.accountId),
                    providerId: "github",
                  })
                  .onConflictDoNothing();
                await context.context.internalAdapter.deleteAccount(github.id);
                await context.context.internalAdapter.deleteUserSessions(context.body.userId);
                await tx.insert(s.events).values({
                  kind: "github_sign_in_removed",
                  actor: actor.id,
                  payload: {
                    userId: context.body.userId,
                    providers: ["openjii"],
                    role: target.role,
                    accessStatus: target.accessStatus,
                    before: {
                      accountIds: accounts.map((account) => account.id),
                      providers: ["github", "openjii"],
                      role: target.role,
                      accessStatus: target.accessStatus,
                    },
                    after: {
                      accountIds: accounts
                        .filter((account) => account.providerId !== "github")
                        .map((account) => account.id),
                      providers: ["openjii"],
                      role: target.role,
                      accessStatus: target.accessStatus,
                    },
                    reason: context.body.reason,
                  },
                });
              }),
            );
            return context.json({ removed: true });
          }),
      ),
      prepareOpenjiiConnection: createAuthEndpoint(
        "/connect/openjii/prepare",
        { method: "POST", requireHeaders: true },
        async (context) =>
          safely(async () => {
            const current = await principal(context);
            const remote = await live(context);
            const proof = await connectionProof(context, current, remote.id);
            const challenge = randomBytes(32).toString("base64url");
            const expiresAt = new Date(Date.now() + 300000);
            await domainTransaction(db, async (tx) => {
              await lockedPrincipal(tx, current, proof);
              if (await isClosedProviderIdentity(tx, "openjii", remote.id)) throw invalid();
              const [owned] = await tx
                .select({ id: s.account.id })
                .from(s.account)
                .where(
                  and(eq(s.account.providerId, "openjii"), eq(s.account.accountId, remote.id)),
                );
              if (owned) throw invalid();
              await tx
                .delete(s.accountConnectionChallenges)
                .where(eq(s.accountConnectionChallenges.sessionId, current.session.id));
              await tx.insert(s.accountConnectionChallenges).values({
                tokenHash: hash(challenge),
                userId: current.user.id,
                sessionId: current.session.id,
                subject: remote.id,
                expiresAt,
              });
            });
            // Only the account holder sees the live identity before explicitly confirming.
            return context.json({
              challenge,
              expiresAt: expiresAt.toISOString(),
              name: remote.name,
              email: remote.email,
            });
          }),
      ),
      confirmOpenjiiConnection: createAuthEndpoint(
        "/connect/openjii/confirm",
        {
          method: "POST",
          requireHeaders: true,
          body: z.object({
            challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
          }),
        },
        async (context) =>
          safely(async () => {
            const current = await principal(context);
            const remote = await live(context);
            const proof = await connectionProof(context, current, remote.id);
            const value = await domainTransaction(db, (tx) =>
              withTransaction(tx, async () => {
                const { user, identity } = await lockedPrincipal(tx, current, proof);
                const [challenge] = await tx
                  .select()
                  .from(s.accountConnectionChallenges)
                  .where(
                    and(
                      eq(s.accountConnectionChallenges.tokenHash, hash(context.body.challenge)),
                      eq(s.accountConnectionChallenges.userId, user.id),
                      eq(s.accountConnectionChallenges.sessionId, current.session.id),
                      gt(s.accountConnectionChallenges.expiresAt, new Date()),
                    ),
                  )
                  .for("update");
                if (
                  !challenge ||
                  challenge.subject !== remote.id ||
                  (await isClosedProviderIdentity(tx, "openjii", remote.id))
                )
                  throw invalid();
                const [owned] = await tx
                  .select({ id: s.account.id })
                  .from(s.account)
                  .where(
                    and(eq(s.account.providerId, "openjii"), eq(s.account.accountId, remote.id)),
                  );
                if (owned) throw invalid();
                // Consume explicitly in this transaction; session deletion is only
                // a cleanup backstop, not the challenge's one-use mechanism.
                await tx
                  .delete(s.accountConnectionChallenges)
                  .where(eq(s.accountConnectionChallenges.tokenHash, challenge.tokenHash));
                const adapter = context.context.internalAdapter;
                const account = await adapter.linkAccount({
                  providerId: "openjii",
                  accountId: remote.id,
                  userId: user.id,
                });
                await tx.insert(s.accountConnections).values({
                  userId: user.id,
                  githubAccountId: identity.id,
                  openjiiAccountId: account.id,
                });
                await adapter.deleteUserSessions(user.id);
                const session = await adapter.createSession(user.id, false, {
                  authAccountId: identity.id,
                });
                if (!session) throw invalid();
                const [event] = await tx
                  .insert(s.events)
                  .values({
                    kind: "openjii_account_connected",
                    actor: user.id,
                    payload: {
                      userId: user.id,
                      providers: ["github", "openjii"],
                      before: {
                        accountIds: [identity.id],
                        providers: ["github"],
                        role: user.role,
                        accessStatus: user.accessStatus,
                      },
                      after: {
                        accountIds: [identity.id, account.id],
                        providers: ["github", "openjii"],
                        role: user.role,
                        accessStatus: user.accessStatus,
                      },
                    },
                  })
                  .returning({ id: s.events.id });
                const [emailSetting] = await tx
                  .select()
                  .from(s.notificationSettings)
                  .where(eq(s.notificationSettings.channel, "email"));
                if (
                  user.emailVerified &&
                  emailSetting?.enabled &&
                  emailSetting.events.includes("openjii_account_connected")
                )
                  await tx.insert(s.notificationOutbox).values({
                    eventId: event.id,
                    channel: "email",
                    recipientUserId: user.id,
                    message: {
                      event: "openjii_account_connected",
                      reference: event.id,
                    },
                  });

                return { session, user };
              }),
            );
            await setSessionCookie(context, value);
            return context.json({ connected: true });
          }),
      ),
    },
  } satisfies BetterAuthPlugin;
}
