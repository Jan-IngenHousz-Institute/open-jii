import { createSession, createUseSessionResult } from "@/test/factories";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useSession } from "@repo/auth/client";

import {
  BrowserPrincipalProvider,
  PrincipalProvider,
  usePrincipal,
  usePrincipalSession,
} from "./principal-context";

function ServerUser({ children }: { children: ReactNode }) {
  return (
    <BrowserPrincipalProvider>
      <PrincipalProvider userId="user-1" sessionId="server-session">
        {children}
      </PrincipalProvider>
    </BrowserPrincipalProvider>
  );
}

describe("usePrincipal", () => {
  afterEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  });

  it("waits for the browser's session outside the platform", () => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ isPending: true }));

    const { result } = renderHook(() => usePrincipal());

    expect(result.current).toEqual({ userId: undefined, isPending: true });
  });

  it("uses the server's user while the browser's session loads", () => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ isPending: true }));

    const { result } = renderHook(
      () => ({ principal: usePrincipal(), session: usePrincipalSession() }),
      { wrapper: ServerUser },
    );

    expect(result.current.principal).toEqual({ userId: "user-1", isPending: false });
    expect(result.current.session).toEqual({ userId: "user-1", sessionId: "server-session" });
  });

  it.each([401, 403, 503])("resolves both hooks consistently after a session %s", (status) => {
    vi.mocked(useSession).mockReturnValue(
      createUseSessionResult({
        data: createSession({ user: { id: "user-2" } }),
        error: Object.assign(new Error("Failed"), { status, statusText: "Failed", error: {} }),
      }),
    );

    const { result } = renderHook(
      () => ({ principal: usePrincipal(), session: usePrincipalSession() }),
      { wrapper: ServerUser },
    );

    const userId = status === 503 ? "user-2" : undefined;
    expect(result.current.principal).toEqual({ userId, isPending: false });
    expect(result.current.session).toEqual({
      userId,
      sessionId: status === 503 ? "session-1" : undefined,
    });
  });

  it("never restores the server principal on a recheck after the browser signs out", () => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
    const { result, rerender } = renderHook(
      () => ({ principal: usePrincipal(), session: usePrincipalSession() }),
      { wrapper: ServerUser },
    );

    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: null }));
    rerender();
    expect(result.current.principal.userId).toBeUndefined();
    expect(result.current.session.sessionId).toBeUndefined();

    vi.mocked(useSession).mockReturnValue(
      createUseSessionResult({ data: null, isPending: true, isRefetching: true }),
    );
    rerender();
    expect(result.current.principal).toEqual({ userId: undefined, isPending: true });
    expect(result.current.session).toEqual({ userId: undefined, sessionId: undefined });
  });

  it("lets the browser's session win once it has loaded", () => {
    vi.mocked(useSession).mockReturnValue(
      createUseSessionResult({ data: createSession({ user: { id: "user-2" } }) }),
    );

    const { result } = renderHook(
      () => ({ principal: usePrincipal(), session: usePrincipalSession() }),
      { wrapper: ServerUser },
    );

    expect(result.current.principal).toEqual({ userId: "user-2", isPending: false });
    expect(result.current.session).toEqual({ userId: "user-2", sessionId: "session-1" });
  });
});
