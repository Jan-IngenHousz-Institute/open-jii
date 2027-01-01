"use client";

import type { Dispatch, ReactNode, SetStateAction } from "react";
import { createContext, useContext, useMemo, useState } from "react";

import { useSession } from "@repo/auth/client";

interface SessionPrincipal {
  userId: string;
  sessionId: string;
}

const ServerPrincipalContext = createContext<SessionPrincipal | null>(null);

interface SignOut {
  sessionId: string | undefined;
  cleanUpFailed: boolean;
}

interface SignOutState {
  signOut: SignOut | null;
  setSignOut: Dispatch<SetStateAction<SignOut | null>>;
}

const SignOutContext = createContext<SignOutState | null>(null);

interface PrincipalProviderProps extends SessionPrincipal {
  children: ReactNode;
}

/** The user the server rendered the page for, so client queries need not wait to learn it. */
export function PrincipalProvider({ userId, sessionId, children }: PrincipalProviderProps) {
  const [signOut, setSignOut] = useState<SignOut | null>(null);
  const signOutState = useMemo(() => ({ signOut, setSignOut }), [signOut]);

  return (
    <ServerPrincipalContext.Provider value={{ userId, sessionId }}>
      <SignOutContext.Provider value={signOutState}>{children}</SignOutContext.Provider>
    </ServerPrincipalContext.Provider>
  );
}

interface Principal {
  userId: string | undefined;
  isPending: boolean;
}

type SessionPhase = "initial" | "settled" | "denied";
const SessionPhaseContext = createContext<SessionPhase | null>(null);

function useSessionPhase({ error, isPending, isRefetching }: ReturnType<typeof useSession>) {
  const inherited = useContext(SessionPhaseContext);
  const [previous, setPrevious] = useState<SessionPhase>("initial");
  if (inherited) return inherited;
  if (isPending || isRefetching) return previous;

  // Better Auth clears errors when rechecking but retains session data after a
  // 403. Only a successful lookup may lift a previous denial.
  const refused = error?.status === 401 || error?.status === 403;
  const phase = refused || (error && previous === "denied") ? "denied" : "settled";
  if (previous !== phase) setPrevious(phase);
  return phase;
}

/** Keep the browser's lookup history when navigation unmounts the platform layout. */
export function BrowserPrincipalProvider({ children }: { children: ReactNode }) {
  const phase = useSessionPhase(useSession());
  return <SessionPhaseContext.Provider value={phase}>{children}</SessionPhaseContext.Provider>;
}

function usePrincipalSource() {
  const serverPrincipal = useContext(ServerPrincipalContext);
  const session = useSession();
  const phase = useSessionPhase(session);
  return {
    session: phase === "denied" ? null : session.data,
    isPending: session.isPending || (phase === "denied" && session.isRefetching),
    serverPrincipal: phase === "initial" ? serverPrincipal : null,
  };
}

type PrincipalSource = ReturnType<typeof usePrincipalSource>;

function identify({ session, isPending, serverPrincipal }: PrincipalSource) {
  if (isPending && serverPrincipal) return serverPrincipal;
  return { userId: session?.user.id, sessionId: session?.session.id };
}

/**
 * A sign-out holds reads back for as long as its own session is the one in the browser, and
 * after that until the page is left. Another session ends the hold, and so does a failed
 * clean-up once the session has ended, because then the page may never be left.
 */
function isHeldBySignOut(signOut: SignOut | null | undefined, source: PrincipalSource) {
  if (!signOut) return false;
  const { sessionId } = identify(source);
  if (sessionId) return sessionId === signOut.sessionId;
  return !signOut.cleanUpFailed;
}

/**
 * Who principal-scoped queries are for. The browser's session wins once it has
 * loaded; until then the server's answer stands in, and outside the platform
 * there is nothing to stand in, so queries wait for the session as before.
 *
 * `isPending` means "do not read now", also while a sign-out runs. The user stays
 * named then, so that the cached answers stay on screen in case it fails: a query
 * has to look at `isPending`, not only at whether there is a `userId`.
 */
export function usePrincipal(): Principal {
  const source = usePrincipalSource();
  const signOut = useContext(SignOutContext)?.signOut;
  const isHeld = isHeldBySignOut(signOut, source);

  if (!source.isPending) {
    return { userId: source.session?.user.id, isPending: isHeld };
  }
  if (source.serverPrincipal) {
    return { userId: source.serverPrincipal.userId, isPending: isHeld };
  }
  return { userId: undefined, isPending: true };
}

/** The session rendered by the platform until Better Auth resolves the browser's session. */
export function usePrincipalSession() {
  return identify(usePrincipalSource());
}

/** Holds principal-scoped reads back while `useSignOut` ends the current session. */
export function useSignOutHold() {
  const setSignOut = useContext(SignOutContext)?.setSignOut;
  const source = usePrincipalSource();

  return {
    start: () => setSignOut?.({ sessionId: identify(source).sessionId, cleanUpFailed: false }),
    cancel: () => setSignOut?.(null),
    endWithSession: () => setSignOut?.((held) => held && { ...held, cleanUpFailed: true }),
  };
}
