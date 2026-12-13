import type { GenericEndpointContext } from "better-auth";
import { APIError } from "better-auth/api";
import { admin } from "better-auth/plugins";
import { defaultRoles } from "better-auth/plugins/admin/access";
import { and, eq, gt } from "drizzle-orm";
import { AsyncLocalStorage } from "node:async_hooks";

import { domainTransaction } from "../../../../common/transaction.server.ts";
import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { isAdministrator } from "../../core/rules/auth-policy.ts";
import { hasCurrentIdentity } from "../repositories/admission.repository.server.ts";
import { hasAcceptedTerms } from "../repositories/terms.repository.server.ts";
import { holdsAdministration, proveAdministration } from "./admin-membership.server.ts";

export const forbiddenAdminPaths = new Set([
  "/admin/create-user",
  "/admin/set-user-password",
  "/admin/impersonate-user",
  "/admin/stop-impersonating",
  "/admin/remove-user",
]);

// These fields are owned by verified OAuth and reasoned membership decisions.
export const protectedUserFields = new Set([
  "id",
  "email",
  "emailVerified",
  "openjiiUserId",
  "admittedOrgId",
  "registered",
  "accessStatus",
  "accessBackfillPending",
  "createdAt",
]);

function snapshot(user: typeof s.user.$inferSelect) {
  return {
    role: user.role,
    banned: user.banned,
    banReason: user.banReason,
    banExpires: user.banExpires?.toISOString() ?? null,
    name: user.name,
    image: user.image,
  };
}

function isMethod(value: unknown): value is (...args: never[]) => unknown {
  return typeof value === "function";
}

/** Keep Better Auth's validation, permissions and writes, but bind every adapter
 * operation in an administrative command to the same audit transaction. Both
 * HTTP dispatch and direct auth.api calls invoke these plugin endpoints. */
export function auditedAdmin(db: Database, environment: Record<string, string | undefined>) {
  const transactions = new AsyncLocalStorage<Transaction>();
  const adapterDatabase = new Proxy(db, {
    get(target, key) {
      const scoped = transactions.getStore() ?? target;
      const value: unknown = Reflect.get(scoped, key);
      return isMethod(value) ? value.bind(scoped) : value;
    },
  });
  const plugin = admin({
    defaultRole: "user",
    adminRoles: ["admin"],
    roles: defaultRoles,
  });

  // Better Auth also removes expired bans when issuing an OAuth session. That
  // system action must retain evidence even though no admin endpoint runs.
  const initialise = plugin.init.bind(plugin);
  plugin.init = (authContext) => {
    const result = initialise(authContext);
    const hooks = result.options.databaseHooks.session.create;
    const nativeBefore = hooks.before.bind(hooks);
    hooks.before = async (session, context) => {
      const work = async (tx: Transaction) => {
        const [before] = await tx
          .select()
          .from(s.user)
          .where(eq(s.user.id, session.userId))
          .for("update");
        await nativeBefore(session, context);
        const [after] = await tx.select().from(s.user).where(eq(s.user.id, session.userId));
        if (before?.banned && after && !after.banned)
          await tx.insert(s.events).values({
            kind: "user_ban_expired",
            actor: "system:auth",
            payload: {
              userId: session.userId,
              before: snapshot(before),
              after: snapshot(after),
              reason: "Ban expired",
            },
          });
      };
      const current = transactions.getStore();
      return current
        ? work(current)
        : domainTransaction(db, (tx) => transactions.run(tx, () => work(tx)));
    };
    return result;
  };

  function wrap<
    E extends {
      (...args: never[]): Promise<unknown>;
      path: string;
      options: unknown;
    },
  >(endpoint: E, kind: string) {
    const wrapped = async (...args: Parameters<E>) => {
      // Preserve the endpoint's exact public input/output type below. At
      // dispatch Better Auth always supplies its internal endpoint context.
      const context = args[0] as GenericEndpointContext;
      const current = context.context.session;
      // Prove membership before taking the lock; the lock only rereads local rows.
      // Only saved administrators are asked; the lock refuses everyone else.
      const membership =
        current && isAdministrator(current.user.role)
          ? await proveAdministration(db, environment, context.headers ?? new Headers(), current)
          : undefined;
      return domainTransaction(db, (tx) =>
        transactions.run(tx, async () => {
          const [actor] = current
            ? await tx.select().from(s.user).where(eq(s.user.id, current.user.id)).for("update")
            : [];
          const [session] = current
            ? await tx
                .select()
                .from(s.session)
                .where(
                  and(
                    eq(s.session.id, current.session.id),
                    eq(s.session.userId, current.user.id),
                    gt(s.session.expiresAt, new Date()),
                  ),
                )
            : [];
          if (
            !actor ||
            !session ||
            actor.banned ||
            actor.accessStatus !== "approved" ||
            !actor.role?.split(",").includes("admin") ||
            session.impersonatedBy ||
            !(await hasCurrentIdentity(tx, environment, actor))
          )
            throw new APIError("FORBIDDEN", {
              message: "Current administrator access is required",
            });
          if (!(await hasAcceptedTerms(tx, actor.id)))
            throw new APIError("FORBIDDEN", {
              message: "Accept the current terms before using the register",
            });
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
                  : "Current administrator access is required",
            });
          // Replace the earlier session snapshot before native permission checks.
          context.context.session = { user: actor, session };
          const body = context.body as Record<string, unknown>;
          const [selectedSession] =
            endpoint.path === "/admin/revoke-user-session" && typeof body.sessionToken === "string"
              ? await tx.select().from(s.session).where(eq(s.session.token, body.sessionToken))
              : [];
          const userId =
            endpoint.path === "/admin/revoke-user-session"
              ? selectedSession?.userId
              : typeof body.userId === "string"
                ? body.userId
                : undefined;
          if (!userId)
            throw new APIError("NOT_FOUND", {
              message: "Account or session not found",
            });
          const [before] = await tx
            .select()
            .from(s.user)
            .where(eq(s.user.id, userId))
            .for("update");
          if (!before)
            throw new APIError("NOT_FOUND", {
              message: "Account or session not found",
            });
          const beforeSessions = await tx
            .select({ id: s.session.id })
            .from(s.session)
            .where(eq(s.session.userId, userId));
          const result = await endpoint(...args);
          const [after] = await tx.select().from(s.user).where(eq(s.user.id, userId));
          if (
            before.role !== after.role ||
            before.banned !== after.banned ||
            before.banExpires?.getTime() !== after.banExpires?.getTime()
          )
            await context.context.internalAdapter.deleteUserSessions(userId);
          const afterSessions = await tx
            .select({ id: s.session.id })
            .from(s.session)
            .where(eq(s.session.userId, userId));
          await tx.insert(s.events).values({
            kind,
            actor: actor.id,
            payload: {
              userId,
              before: {
                ...snapshot(before),
                sessionIds: beforeSessions.map((s) => s.id).sort(),
              },
              after: {
                ...snapshot(after),
                sessionIds: afterSessions.map((s) => s.id).sort(),
              },
              reason:
                typeof body.banReason === "string"
                  ? body.banReason
                  : body.data &&
                      typeof body.data === "object" &&
                      "banReason" in body.data &&
                      typeof body.data.banReason === "string"
                    ? body.data.banReason
                    : null,
            },
          });
          return result;
        }),
      );
    };
    return Object.assign(wrapped, endpoint);
  }
  plugin.endpoints.setRole = wrap(plugin.endpoints.setRole, "user_role_set");
  plugin.endpoints.banUser = wrap(plugin.endpoints.banUser, "user_banned");
  plugin.endpoints.unbanUser = wrap(plugin.endpoints.unbanUser, "user_unbanned");
  plugin.endpoints.adminUpdateUser = wrap(plugin.endpoints.adminUpdateUser, "user_updated");
  plugin.endpoints.revokeUserSession = wrap(
    plugin.endpoints.revokeUserSession,
    "user_session_revoked",
  );
  plugin.endpoints.revokeUserSessions = wrap(
    plugin.endpoints.revokeUserSessions,
    "user_sessions_revoked",
  );
  return {
    plugin,
    adapterDatabase,
    withTransaction: <T>(tx: Transaction, work: () => Promise<T>) => transactions.run(tx, work),
  };
}
