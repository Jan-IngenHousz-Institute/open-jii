import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { github } from "better-auth/social-providers";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { eq } from "drizzle-orm";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";

import { database } from "../../../../db/client.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as schema from "../../../../db/schema.ts";
import { seedGate } from "../../../seeds/core/rules/seeds-release-setting.server.ts";
import { initialAccess } from "../../core/rules/access-policy.server.ts";
import { configuredAuthProviders } from "../../core/rules/auth-config.server.ts";
import { isAdministrator, requireApproved } from "../../core/rules/auth-policy.ts";
import type { admittedProfile } from "../../core/rules/auth-policy.ts";
import {
  currentIdentity,
  isClosedProviderIdentity,
  isRetiredProviderIdentity,
  recognizedIdentities,
} from "../repositories/admission.repository.server.ts";
import { requireTerms } from "../repositories/terms.repository.server.ts";
import { proveAdministration } from "./admin-membership.server.ts";
import { authLogger } from "./auth-logging.server.ts";
import { hasLiveOpenjiiSession, openjiiAuth, openjiiReturnCookie } from "./openjii-auth.server.ts";
import { openjiiConnect } from "./openjii-connect.server.ts";
import {
  auditedAdmin,
  forbiddenAdminPaths,
  protectedUserFields,
} from "./privileged-audit.server.ts";
import { authRateLimit, prepareAuthRequest, rateLimitResponse } from "./rate-limit.server.ts";

const envSchema = z.object({
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  OPENJII_REQUIRED_ORG_ID: z.string().default(""),
  BOOTSTRAP_ADMIN_EMAILS: z.string().default(""),
});
let instance: ReturnType<typeof createAuth> | undefined;
export function createAuth(environment: Record<string, string | undefined>, db: Database) {
  const providers = configuredAuthProviders(environment);
  if (!providers.length) throw new Error("At least one login provider must be configured");
  const env = envSchema.parse(environment);
  const claims = new AsyncLocalStorage<{
    profile?: ReturnType<typeof admittedProfile>;
    githubId?: string;
    jiiMember?: boolean;
  }>();
  const verifiedFields = () => {
    const profile = claims.getStore()?.profile;
    return profile
      ? {
          openjiiUserId: profile.sub,
          admittedOrgId: profile.orgs.includes(env.OPENJII_REQUIRED_ORG_ID)
            ? env.OPENJII_REQUIRED_ORG_ID
            : "",
          registered: profile.registered,
        }
      : {};
  };
  const githubOptions = {
    clientId: environment.AUTH_GITHUB_CLIENT_ID ?? "",
    clientSecret: environment.AUTH_GITHUB_CLIENT_SECRET ?? "",
    disableDefaultScope: true,
    disableIdTokenSignIn: true,
  };
  const nativeGithub = github(githubOptions);

  const privileged = auditedAdmin(db, environment);
  const instance = betterAuth({
    appName: "openJII Lab",
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    database: drizzleAdapter(privileged.adapterDatabase, {
      provider: "pg",
      schema,
    }),
    advanced: {
      cookiePrefix: "jii-assets",
      ipAddress: { ipAddressHeaders: ["x-jii-client-ip"] },
    },
    rateLimit: authRateLimit(db),
    logger: authLogger,
    emailAndPassword: { enabled: false },
    account: { accountLinking: { enabled: false } },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (
          ["/delete-user", "/delete-user/callback", "/link-social", "/unlink-account"].includes(
            context.path,
          )
        ) {
          throw new APIError("FORBIDDEN", {
            message: "Use the account privacy request process",
          });
        }
        if (forbiddenAdminPaths.has(context.path))
          throw new APIError("FORBIDDEN", {
            message:
              "This administrative operation is disabled; use OAuth sign-in or the reviewed account privacy process",
          });

        // Admission belongs to the shared auth boundary, including Better Auth's admin endpoints.
        if (
          context.path.startsWith("/sign-in/") ||
          context.path.includes("/callback/") ||
          context.path === "/sign-out" ||
          context.path === "/get-session" ||
          context.path === "/error" ||
          context.path === "/openjii-return"
        )
          return;
        const current = await getSessionFromCtx(context);
        if (!current) return;
        const identity = await currentIdentity(db, environment, current.user, current.session);
        if (
          !identity ||
          !(await hasLiveOpenjiiSession(
            db,
            environment,
            context.headers ?? new Headers(),
            current,
            identity,
          ))
        ) {
          throw new APIError("UNAUTHORIZED", {
            message: "Sign-in admission is no longer valid",
          });
        }
        try {
          // Only the reviewed connection endpoints may use the independent
          // Seeds admission path; their handlers prove live JII membership.
          if (!(
            seedGate(environment).mode === "organization" &&
            ["/connect/openjii/prepare", "/connect/openjii/confirm"].includes(context.path)
          ))
            requireApproved(current.user.accessStatus);
          await requireTerms(db, current.user.id, environment);
        } catch {
          throw new APIError("FORBIDDEN", {
            message: "Register access requires approval",
          });
        }
        // Native admin reads and writes need live JII membership, like ensureAdmin.
        if (context.path.startsWith("/admin/") && isAdministrator(current.user.role)) {
          const result = await proveAdministration(
            db,
            environment,
            context.headers ?? new Headers(),
            current,
          );
          if (result.status === "refused")
            throw new APIError("FORBIDDEN", { message: result.message });
        }
      }),
      after: createAuthMiddleware(async (context) => {
        if (context.path === "/sign-out")
          context.setCookie(openjiiReturnCookie(environment), "", {
            path: "/",
            httpOnly: true,
            secure: new URL(env.BETTER_AUTH_URL).protocol === "https:",
            sameSite: "lax",
            maxAge: 0,
          });
        if (context.path !== "/get-session") return;
        const current = await getSessionFromCtx(context);
        // after hooks preserve null for both HTTP and direct auth.api callers.
        if (!current) return;
        const identity = await currentIdentity(db, environment, current.user, current.session);
        if (!identity) {
          deleteSessionCookie(context);
          return context.json(null);
        }
        if (
          !(await hasLiveOpenjiiSession(
            db,
            environment,
            context.headers ?? new Headers(),
            current,
            identity,
          ))
        ) {
          deleteSessionCookie(context);
          context.setCookie("jii-assets.openjii-ended", "1", {
            path: "/",
            httpOnly: true,
            secure: new URL(env.BETTER_AUTH_URL).protocol === "https:",
            sameSite: "lax",
            maxAge: 300,
          });
          return context.json(null);
        }
      }),
    },
    socialProviders: providers.includes("github")
      ? {
          github: {
            ...githubOptions,
            getUserInfo: async (tokens) => {
              const result = await nativeGithub.getUserInfo(tokens);
              if (
                !result ||
                result.user.emailVerified !== true ||
                !z.email().safeParse(result.user.email).success
              )
                return null;
              const id = String(result.data.id);
              if (!/^[1-9][0-9]*$/.test(id)) return null;
              if (
                (await isClosedProviderIdentity(db, "github", id)) ||
                (await isRetiredProviderIdentity(db, "github", id))
              )
                return null;
              const context = claims.getStore();
              if (!context) return null;
              context.githubId = id;
              return result;
            },
          },
        }
      : {},
    session: {
      additionalFields: {
        authAccountId: {
          type: "string",
          required: false,
          input: false,
          returned: false,
        },
        openjiiCheckedAt: {
          type: "date",
          required: false,
          input: false,
          returned: false,
        },
      },
    },
    user: {
      additionalFields: {
        accessStatus: {
          type: "string",
          required: true,
          defaultValue: "pending",
          input: false,
        },
        registered: { type: "boolean", required: false, input: false },
        openjiiUserId: { type: "string", input: false },
        admittedOrgId: { type: "string", input: false },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (data) => {
            const [closed] = await privileged.adapterDatabase
              .select()
              .from(schema.accountClosures)
              .where(eq(schema.accountClosures.userId, data.userId));
            if (closed)
              throw new APIError("FORBIDDEN", {
                message: "This account is closed",
              });

            const accounts = await recognizedIdentities(privileged.adapterDatabase, {
              id: data.userId,
            });
            const trusted = claims.getStore();
            const identity = trusted?.githubId
              ? accounts?.find(
                  (account) =>
                    account.providerId === "github" && account.accountId === trusted.githubId,
                )
              : trusted?.profile
                ? accounts?.find(
                    (account) =>
                      account.providerId === "openjii" &&
                      account.accountId === trusted.profile?.sub,
                  )
                : data.authAccountId
                  ? accounts?.find((account) => account.id === data.authAccountId)
                  : accounts?.length === 1
                    ? accounts[0]
                    : undefined;
            return { data: { ...data, authAccountId: identity?.id ?? null } };
          },
        },
      },
      user: {
        create: {
          before: async (data) => {
            const trusted = claims.getStore();
            if (
              trusted?.githubId &&
              (await isRetiredProviderIdentity(
                privileged.adapterDatabase,
                "github",
                trusted.githubId,
              ))
            )
              throw new APIError("FORBIDDEN", {
                message: "This sign-in method has been removed",
              });
            const admission = initialAccess(environment, {
              providerId: trusted?.githubId ? "github" : trusted?.profile ? "openjii" : undefined,
              accountId: trusted?.githubId ?? trusted?.profile?.sub,
              email: data.email,
              emailVerified: trusted?.githubId ? true : trusted?.profile?.email_verified === true,
              orgIds: trusted?.profile?.orgs,
              jiiMember: trusted?.jiiMember === true,
            });
            return { data: { ...data, ...verifiedFields(), ...admission } };
          },
        },
        update: {
          before: async (data, context) => {
            // Native admin/update-user accepts arbitrary additional fields, even input:false.
            if (Object.hasOwn(data, "accessStatus") || Object.hasOwn(data, "accessBackfillPending"))
              throw new APIError("FORBIDDEN", {
                message: "Use a membership decision with a reason to change register access",
              });
            if (
              context?.path === "/admin/update-user" &&
              [...protectedUserFields].some((key) => Object.hasOwn(data, key))
            )
              throw new APIError("FORBIDDEN", {
                message: "Provider identity cannot be edited here",
              });
            return { data: { ...data, ...verifiedFields() } };
          },
        },
      },
    },
    onAPIError: { errorURL: "/login" },
    plugins: [
      privileged.plugin,
      openjiiConnect(db, environment, privileged.withTransaction),
      openjiiAuth(db, environment, (profile, operation, jiiMember) =>
        claims.run({ profile, jiiMember }, operation),
      ),
      tanstackStartCookies(),
    ],
  });
  return {
    ...instance,
    handler: (request: Request) =>
      claims.run({}, async () => {
        const response = await instance.handler(prepareAuthRequest(request));
        if (response.status !== 429) return response;
        console.warn("auth_rate_limited");
        return rateLimitResponse(response.headers.get("x-retry-after"));
      }),
  };
}
export function auth() {
  instance ??= createAuth(process.env, database().db);
  return instance;
}
