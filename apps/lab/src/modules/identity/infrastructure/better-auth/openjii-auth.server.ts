import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { z } from "zod";

import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { configuredAuthProviders, openjiiConfig } from "../../core/rules/auth-config.server.ts";
import {
  admittedProfile,
  bootstrapRole,
  isAdministrator,
  safeReturnTo,
} from "../../core/rules/auth-policy.ts";
import {
  OPENJII_EMAIL_CONFLICT_MESSAGE,
  OPENJII_RETURNING_EMAIL_CONFLICT_MESSAGE,
} from "../../core/rules/signin-messages.ts";
import {
  checkOpenjiiMembership,
  checkOpenjiiOrganizationRole,
  checkOpenjiiSession,
} from "../adapters/openjii-session.server.ts";
import {
  hasCurrentIdentity,
  isClosedProviderIdentity,
} from "../repositories/admission.repository.server.ts";
import { proveAdministration } from "./admin-membership.server.ts";

export function openjiiReturnCookie(environment: Record<string, string | undefined>) {
  return new URL(environment.BETTER_AUTH_URL ?? "http://localhost").protocol === "https:"
    ? "__Host-jii-assets.openjii-return"
    : "jii-assets.openjii-return";
}
const returnSchema = z.object({
  nonce: z.string(),
  redirect: z.string(),
  createdAt: z.number(),
});
async function validReturn(
  context: GenericEndpointContext,
  environment: Record<string, string | undefined>,
  state: string,
  redirect: string,
) {
  const raw = await context.getSignedCookie(
    openjiiReturnCookie(environment),
    context.context.secret,
  );
  if (!raw) return false;
  try {
    const saved = returnSchema.parse(JSON.parse(raw));
    return (
      saved.nonce === state &&
      saved.redirect === safeReturnTo(redirect) &&
      Date.now() - saved.createdAt < 300000 &&
      saved.createdAt <= Date.now()
    );
  } catch {
    return false;
  }
}
export function openjiiAuth(
  db: Database,
  environment: Record<string, string | undefined>,
  withProfile: <T>(
    profile: ReturnType<typeof admittedProfile>,
    operation: () => Promise<T>,
    jiiMember: boolean,
  ) => Promise<T>,
) {
  return {
    id: "openjii-session",
    endpoints: {
      openjiiReturnReady: createAuthEndpoint(
        "/openjii-return",
        {
          method: "GET",
          requireHeaders: true,
          query: z.object({ state: z.string(), redirect: z.string() }),
        },
        async (context) => {
          context.setHeader("Cache-Control", "no-store");
          return context.json({
            ready:
              configuredAuthProviders(environment).includes("openjii") &&
              (await validReturn(
                context,
                environment,
                context.query.state,
                context.query.redirect,
              )),
          });
        },
      ),
      signInOpenjii: createAuthEndpoint(
        "/sign-in/openjii",
        {
          method: "POST",
          requireHeaders: true,
          body: z.object({
            redirect: z.string().optional(),
            returning: z.boolean().optional(),
            state: z.string().optional(),
          }),
        },
        async (context) => {
          context.setHeader("Cache-Control", "no-store");
          if (!configuredAuthProviders(environment).includes("openjii"))
            throw new APIError("NOT_FOUND", {
              message: "openJII sign-in is disabled",
            });
          // SameSite also admits sibling subdomains. Only Equipment may initiate the exchange.
          if (context.headers.get("origin") !== new URL(environment.BETTER_AUTH_URL ?? "").origin)
            throw new APIError("FORBIDDEN", {
              message: "Sign-in must start on openJII Lab",
            });
          const config = openjiiConfig(environment);
          const redirect = safeReturnTo(context.body.redirect);
          const returnCookie = openjiiReturnCookie(environment);
          const returnAttributes = {
            path: "/",
            httpOnly: true,
            secure: new URL(environment.BETTER_AUTH_URL ?? "").protocol === "https:",
            sameSite: "lax" as const,
            maxAge: 300,
          };
          if (context.body.returning) {
            const valid = await validReturn(
              context,
              environment,
              context.body.state ?? "",
              redirect,
            );
            context.setCookie(returnCookie, "", {
              ...returnAttributes,
              maxAge: 0,
            });
            if (!valid)
              throw new APIError("UNAUTHORIZED", {
                message: "Choose Continue with openJII to start sign-in.",
              });
          }
          const checked = await checkOpenjiiSession(config, context.headers);
          if (checked.status === "unavailable")
            throw new APIError("BAD_GATEWAY", {
              message:
                "openJII is unavailable. Try again later or use your existing GitHub sign-in.",
            });
          if (checked.status === "invalid") {
            if (context.body.returning)
              throw new APIError("UNAUTHORIZED", {
                message:
                  "No openJII session was found after returning. Please try signing in again.",
              });
            const callback = new URL("/login/openjii", environment.BETTER_AUTH_URL);
            const nonce = randomBytes(32).toString("base64url");
            callback.searchParams.set("redirect", redirect);
            callback.searchParams.set("state", nonce);
            await context.setSignedCookie(
              returnCookie,
              JSON.stringify({ nonce, redirect, createdAt: Date.now() }),
              context.context.secret,
              returnAttributes,
            );
            const login = new URL(config.loginUrl);
            login.searchParams.set("callbackUrl", callback.href);
            return context.json({ url: login.href });
          }
          const remote = checked.user;
          if (await isClosedProviderIdentity(db, "openjii", remote.id))
            throw new APIError("FORBIDDEN", {
              message: "This account is closed",
            });
          const membership = await checkOpenjiiMembership(
            config,
            context.headers,
            environment.OPENJII_REQUIRED_ORG_ID ?? "",
          );
          if (membership === "unavailable")
            throw new APIError("BAD_GATEWAY", {
              message: "openJII membership could not be checked. Please try again later.",
            });
          const profile = admittedProfile(
            {
              sub: remote.id,
              email: remote.email,
              email_verified: remote.emailVerified,
              name: remote.name,
              picture: remote.image ?? undefined,
              registered: remote.registered,
              orgs: membership === "member" ? [environment.OPENJII_REQUIRED_ORG_ID] : [],
            },
            "",
          );
          // Creation-only admin promotion needs live JII membership for this subject.
          const [known] = await db
            .select({ id: s.account.id })
            .from(s.account)
            .where(and(eq(s.account.providerId, "openjii"), eq(s.account.accountId, remote.id)));
          const promotion =
            !known &&
            bootstrapRole(
              remote.email,
              environment.BOOTSTRAP_ADMIN_EMAILS ?? "",
              remote.emailVerified,
            ) === "admin"
              ? await checkOpenjiiOrganizationRole(config, context.headers, config.adminOrgId)
              : undefined;
          if (promotion?.status === "unavailable")
            throw new APIError("BAD_GATEWAY", {
              message: "openJII membership could not be checked. Please try again later.",
            });
          return withProfile(
            profile,
            async () => {
              const adapter = context.context.internalAdapter;
              const [identity] = await db
                .select()
                .from(s.account)
                .where(
                  and(eq(s.account.providerId, "openjii"), eq(s.account.accountId, remote.id)),
                );
              let user = identity ? await adapter.findUserById(identity.userId) : null;
              if (!user) {
                const existing = await adapter.findUserByEmail(remote.email.toLowerCase());
                if (existing)
                  throw new APIError("CONFLICT", {
                    message: OPENJII_EMAIL_CONFLICT_MESSAGE,
                  });
                const created = await adapter.createOAuthUser(
                  {
                    name: profile.name,
                    email: remote.email.toLowerCase(),
                    emailVerified: remote.emailVerified,
                    image: remote.image,
                  },
                  { providerId: "openjii", accountId: remote.id, userId: "" },
                );
                user = created.user;
              } else {
                const [connected] = await db
                  .select()
                  .from(s.accountConnections)
                  .where(eq(s.accountConnections.userId, user.id));
                if (!connected) {
                  const emailOwner = await adapter.findUserByEmail(remote.email.toLowerCase());
                  if (emailOwner && emailOwner.user.id !== user.id)
                    throw new APIError("CONFLICT", {
                      message: OPENJII_RETURNING_EMAIL_CONFLICT_MESSAGE,
                    });
                  if (!(await hasCurrentIdentity(db, environment, user)))
                    throw new APIError("UNAUTHORIZED", {
                      message: "Account identity is no longer valid",
                    });
                  user = await adapter.updateUser(user.id, {
                    name: profile.name,
                    email: remote.email.toLowerCase(),
                    emailVerified: remote.emailVerified,
                    image: remote.image,
                  });
                }
              }
              if (!user || !(await hasCurrentIdentity(db, environment, user)))
                throw new APIError("UNAUTHORIZED", {
                  message: "Account identity is no longer valid",
                });
              // The native adapter runs closure and ban hooks and generates a fresh local token.
              const session = await adapter.createSession(user.id, false, {
                openjiiCheckedAt: new Date(),
              });
              if (!session)
                throw new APIError("UNAUTHORIZED", {
                  message: "Could not create a Lab session",
                });
              await setSessionCookie(context, { session, user });
              context.setCookie("jii-assets.openjii-ended", "", {
                path: "/",
                httpOnly: true,
                secure: new URL(environment.BETTER_AUTH_URL ?? "").protocol === "https:",
                sameSite: "lax",
                maxAge: 0,
              });
              return context.json({ url: redirect });
            },
            promotion?.status === "member",
          );
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}

const CHECK_INTERVAL = 5 * 60 * 1000;
const OUTAGE_GRACE = 60 * 60 * 1000;
export async function hasLiveOpenjiiSession(
  db: Database,
  environment: Record<string, string | undefined>,
  headers: Headers,
  current: { session: { id: string }; user: { id: string } },
  identity: Pick<typeof s.account.$inferSelect, "providerId" | "accountId">,
) {
  if (identity.providerId !== "openjii") return true;
  const subject = identity.accountId;
  const [saved] = await db
    .select({ checkedAt: s.session.openjiiCheckedAt })
    .from(s.session)
    .where(and(eq(s.session.id, current.session.id), eq(s.session.userId, current.user.id)));
  if (!saved) return false;
  if (saved.checkedAt && Date.now() - saved.checkedAt.getTime() < CHECK_INTERVAL) return true;
  // A persisted row lock coalesces checks across requests and service instances.
  // Only the successful-check timestamp is stored. No remote cookie or answer is saved.
  const live = await db.transaction(async (tx) => {
    const [session] = await tx
      .select()
      .from(s.session)
      .where(and(eq(s.session.id, current.session.id), eq(s.session.userId, current.user.id)))
      .for("update");
    if (!session) return false;
    const lastGood = session.openjiiCheckedAt?.getTime();
    const age = lastGood === undefined ? Infinity : Date.now() - lastGood;
    if (age < CHECK_INTERVAL) return true;
    const result = await checkOpenjiiSession(openjiiConfig(environment), headers);
    if (result.status === "valid" && result.user.id === subject) {
      await tx
        .update(s.session)
        .set({ openjiiCheckedAt: new Date() })
        .where(eq(s.session.id, session.id));
      return "rechecked" as const;
    }
    if (result.status === "unavailable" && age < OUTAGE_GRACE) return true;
    await tx.delete(s.session).where(eq(s.session.id, session.id));
    return false;
  });
  if (live !== "rechecked") return live;
  // After the row lock: observe administrators' membership through the
  // request's shared proof. A failure is counted, never a sign-out.
  const [account] = await db
    .select({ role: s.user.role })
    .from(s.user)
    .where(eq(s.user.id, current.user.id));
  if (isAdministrator(account?.role)) await proveAdministration(db, environment, headers, current);
  return true;
}
