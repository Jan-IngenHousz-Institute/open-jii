import { createSession, createUseSessionResult } from "@/test/factories";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useSession } from "@repo/auth/client";

import { PrincipalProvider, usePrincipal, usePrincipalSession } from "./principal-context";

function ServerUser({ children }: { children: ReactNode }) {
  return (
    <PrincipalProvider userId="user-1" sessionId="server-session">
      {children}
    </PrincipalProvider>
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
