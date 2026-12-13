import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { database } from "../../../db/client.server.ts";
import { configuredAuthProviders } from "../core/rules/auth-config.server.ts";
import {
  isAdministrator,
  requireApproved,
  requireRole,
  withoutAdministration,
} from "../core/rules/auth-policy.ts";
import { openAccessEnabled } from "../core/rules/open-access.server.ts";
import {
  proveAdministration,
  requireAdministration,
} from "../infrastructure/better-auth/admin-membership.server.ts";
import { auth } from "../infrastructure/better-auth/auth.server.ts";
import { createOpenProposalActor } from "../infrastructure/better-auth/open-proposals.server.ts";
import {
  needsTermsAcceptance,
  requireTerms,
} from "../infrastructure/repositories/terms.repository.server.ts";
export const getLoginProviders = createServerFn({ method: "GET" }).handler(async () => {
  setResponseHeader("Cache-Control", "no-store");
  return configuredAuthProviders(process.env);
});
export const getSession = createServerFn({ method: "GET" }).handler(async () => {
  setResponseHeader("Cache-Control", "no-store");
  if (!configuredAuthProviders(process.env).length) return null;
  const session = await auth().api.getSession({
    headers: getRequestHeaders(),
  });
  return session
    ? {
        ...session,
        needsTerms: await needsTermsAcceptance(database().db, session.user.id),
      }
    : null;
});
// The saved role, for the guards below only.
const approvedSession = createServerFn({ method: "GET" }).handler(async () => {
  const session = await getSession();
  if (!session) throw new Error("Unauthorized");
  requireApproved(session.user.accessStatus);
  await requireTerms(database().db, session.user.id);
  return session;
});
type ApprovedSession = Awaited<ReturnType<typeof approvedSession>>;
function ordinary(session: ApprovedSession): ApprovedSession {
  return {
    ...session,
    user: { ...session.user, role: withoutAdministration(session.user.role) },
  };
}
// Ordinary approved use. The returned role never carries administration.
export const ensureSession = createServerFn({ method: "GET" }).handler(async () =>
  ordinary(await approvedSession()),
);
// Administration needs the saved admin role and live JII membership proved
// with this request's own openJII session.
export const ensureAdmin = createServerFn({ method: "GET" }).handler(async () => {
  const session = await approvedSession();
  requireRole(session.user.role, "admin");
  await requireAdministration(database().db, process.env, getRequestHeaders(), session);
  return session;
});
// For ordinary commands where an administrator may also act on other people's
// records. A failed proof leaves ordinary use only, without refusing the call.
export const ensureSessionWithAdministration = createServerFn({
  method: "GET",
}).handler(async () => {
  const session = await approvedSession();
  if (!isAdministrator(session.user.role)) return ordinary(session);
  const result = await proveAdministration(
    database().db,
    process.env,
    getRequestHeaders(),
    session,
  );
  return result.status === "proved" ? session : ordinary(session);
});

// Whether this request may administer, for pages that show admin affordances.
// Never authority on its own: every admin server function proves again.
export const getAdministration = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ administration: boolean; message: string | null }> => {
    setResponseHeader("Cache-Control", "no-store");
    const session = await getSession();
    if (!session || session.user.accessStatus !== "approved" || !isAdministrator(session.user.role))
      return { administration: false, message: null };
    const result = await proveAdministration(
      database().db,
      process.env,
      getRequestHeaders(),
      session,
    );
    return result.status === "proved"
      ? { administration: true, message: null }
      : { administration: false, message: result.message };
  },
);

export const getOpenjiiSessionNotice = createServerFn({
  method: "GET",
}).handler(async () => {
  setResponseHeader("Cache-Control", "no-store");
  return getCookie("jii-assets.openjii-ended") === "1";
});

export const getOpenjiiReturnState = createServerFn({ method: "GET" })
  .validator(z.object({ state: z.string(), redirect: z.string() }))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    if (!configuredAuthProviders(process.env).includes("openjii")) return false;
    return (
      await auth().api.openjiiReturnReady({
        headers: getRequestHeaders(),
        query: data,
      })
    ).ready;
  });

export const ensureOpenSession = createServerFn({ method: "GET" }).handler(async () => {
  if (!openAccessEnabled()) return ensureSession();
  const session = await getSession();
  if (!session) throw new Error("Unauthorized");
  if (session.user.accessStatus === "approved") return ensureSession();
  const openSession = { ...session, user: { ...session.user, role: "user" } };
  await createOpenProposalActor(database().db, openSession);
  return openSession;
});
// As ensureOpenSession, but an approved administrator keeps administration
// when this request proves live JII membership. Open-level users never do.
// Keep this body in step with ensureOpenSession; a shared plain helper here
// would import server-only code into the client bundle.
export const ensureOpenSessionWithAdministration = createServerFn({
  method: "GET",
}).handler(async () => {
  if (!openAccessEnabled()) return ensureSessionWithAdministration();
  const session = await getSession();
  if (!session) throw new Error("Unauthorized");
  if (session.user.accessStatus === "approved") return ensureSessionWithAdministration();
  const openSession = { ...session, user: { ...session.user, role: "user" } };
  await createOpenProposalActor(database().db, openSession);
  return openSession;
});

export const getOpenProposalsAvailability = createServerFn({
  method: "GET",
}).handler(async () => {
  setResponseHeader("Cache-Control", "no-store");
  if (!openAccessEnabled()) return false;
  try {
    await ensureOpenSession();
    return true;
  } catch {
    return false;
  }
});
