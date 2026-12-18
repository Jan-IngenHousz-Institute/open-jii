"use client";

import type { ReactNode } from "react";
import { createContext, useContext, useMemo, useState } from "react";

import { useSession } from "@repo/auth/client";

interface SessionPrincipal {
  userId: string;
  sessionId: string;
}

const ServerPrincipalContext = createContext<SessionPrincipal | null>(null);

interface SigningOut {
  isSigningOut: boolean;
  setSigningOut: (isSigningOut: boolean) => void;
}

const SigningOutContext = createContext<SigningOut | null>(null);

interface PrincipalProviderProps extends SessionPrincipal {
  children: ReactNode;
}

/** The user the server rendered the page for, so client queries need not wait to learn it. */
export function PrincipalProvider({ userId, sessionId, children }: PrincipalProviderProps) {
  const [isSigningOut, setSigningOut] = useState(false);
  const signingOut = useMemo(() => ({ isSigningOut, setSigningOut }), [isSigningOut]);

  return (
    <ServerPrincipalContext.Provider value={{ userId, sessionId }}>
      <SigningOutContext.Provider value={signingOut}>{children}</SigningOutContext.Provider>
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

/**
 * Who principal-scoped queries are for. The browser's session wins once it has
 * loaded; until then the server's answer stands in, and outside the platform
 * there is nothing to stand in, so queries wait for the session as before. From
 * the start of a sign-out nobody is, since the session still names the user
 * until Better Auth's refetch answers.
 */
export function usePrincipal(): Principal {
  const { session, isPending, serverPrincipal } = usePrincipalSource();
  const isSigningOut = useContext(SigningOutContext)?.isSigningOut === true;

  if (isSigningOut) {
    return { userId: undefined, isPending: true };
  }
  if (!isPending) {
    return { userId: session?.user.id, isPending: false };
  }
  if (serverPrincipal) {
    return { userId: serverPrincipal.userId, isPending: false };
  }
  return { userId: undefined, isPending: true };
}

/** The session rendered by the platform until Better Auth resolves the browser's session. */
export function usePrincipalSession() {
  const { session, isPending, serverPrincipal } = usePrincipalSource();
  if (isPending && serverPrincipal) return serverPrincipal;
  return { userId: session?.user.id, sessionId: session?.session.id };
}

/** Withdraws the principal while a sign-out runs, or restores it when one fails. */
export function useSetSigningOut() {
  return useContext(SigningOutContext)?.setSigningOut;
}
