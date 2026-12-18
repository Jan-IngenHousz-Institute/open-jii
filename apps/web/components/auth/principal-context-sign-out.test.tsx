import { createSession } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, AllProviders, waitFor } from "@/test/test-utils";
import { renderHook } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { revalidateAuth as RevalidateAuth } from "~/app/actions/revalidate";
import { env } from "~/env";
import type { useLinkedAccounts as UseLinkedAccounts } from "~/hooks/auth/useLinkedAccounts/useLinkedAccounts";
import type { usePasskeys as UsePasskeys } from "~/hooks/auth/usePasskeys/usePasskeys";
import type { useSignOut as UseSignOut } from "~/hooks/auth/useSignOut/useSignOut";

import type { useSession as UseSession } from "@repo/auth/client";
import type { Session } from "@repo/auth/types";

import type * as PrincipalContext from "./principal-context";

vi.unmock("@repo/auth/client");

const authUrl = `${env.NEXT_PUBLIC_API_URL}/api/v1/auth`;

let principalContext: typeof PrincipalContext;
let revalidateAuth: typeof RevalidateAuth;
let useLinkedAccounts: typeof UseLinkedAccounts;
let usePasskeys: typeof UsePasskeys;
let useSession: typeof UseSession;
let useSignOut: typeof UseSignOut;

// Better Auth keeps the session in a module-level store, so each test gets a fresh client,
// created after MSW has patched `fetch`.
beforeEach(async () => {
  vi.resetModules();
  principalContext = await import("./principal-context");
  ({ revalidateAuth } = await import("~/app/actions/revalidate"));
  ({ useLinkedAccounts } = await import("~/hooks/auth/useLinkedAccounts/useLinkedAccounts"));
  ({ usePasskeys } = await import("~/hooks/auth/usePasskeys/usePasskeys"));
  ({ useSession } = await import("@repo/auth/client"));
  ({ useSignOut } = await import("~/hooks/auth/useSignOut/useSignOut"));
});

let releaseSession: (session: Session | null) => void = () => undefined;

afterEach(() => {
  releaseSession(null);
});

function ServerUser({ children }: { children: ReactNode }) {
  const { BrowserPrincipalProvider, PrincipalProvider } = principalContext;
  return (
    <AllProviders>
      <BrowserPrincipalProvider>
        <PrincipalProvider userId="user-1" sessionId="server-session">
          {children}
        </PrincipalProvider>
      </BrowserPrincipalProvider>
    </AllProviders>
  );
}

function serveSession(first: Session | null) {
  let answer = Promise.resolve(first);
  server.use(http.get(`${authUrl}/get-session`, async () => HttpResponse.json(await answer)));

  return {
    hold() {
      const held = Promise.withResolvers<Session | null>();
      answer = held.promise;
      releaseSession = held.resolve;
      return held.resolve;
    },
  };
}

function serveReads() {
  const passkeys = vi.fn();
  const accounts = vi.fn();
  server.use(
    http.get(`${authUrl}/passkey/list-user-passkeys`, () => {
      passkeys();
      return HttpResponse.json([]);
    }),
    http.get(`${authUrl}/list-accounts`, () => {
      accounts();
      return HttpResponse.json([]);
    }),
    http.post(`${authUrl}/sign-out`, () => HttpResponse.json({ success: true })),
  );
  return { passkeys, accounts };
}

function useSignInMethodReads() {
  usePasskeys();
  useLinkedAccounts();
  return {
    principal: principalContext.usePrincipal(),
    session: useSession(),
    signOut: useSignOut(),
  };
}

describe("usePrincipal during a sign-out", () => {
  it("asks for nothing from the start of a sign-out until the session has ended", async () => {
    const session = serveSession(createSession({ user: { id: "user-1" } }));
    const { passkeys, accounts } = serveReads();
    const { result } = renderHook(() => useSignInMethodReads(), { wrapper: ServerUser });
    await waitFor(() => expect(result.current.session.data?.user.id).toBe("user-1"));
    await waitFor(() => expect(accounts).toHaveBeenCalledOnce());
    expect(passkeys).toHaveBeenCalledOnce();

    const release = session.hold();
    await act(() => result.current.signOut.mutateAsync());
    await waitFor(() => expect(result.current.session.isRefetching).toBe(true));

    expect(result.current.principal).toEqual({ userId: undefined, isPending: true });
    expect(passkeys).toHaveBeenCalledOnce();
    expect(accounts).toHaveBeenCalledOnce();

    release(null);
    await waitFor(() => expect(result.current.session.isRefetching).toBe(false));

    expect(result.current.session.data).toBeNull();
    expect(passkeys).toHaveBeenCalledOnce();
    expect(accounts).toHaveBeenCalledOnce();
  });

  it.each([
    ["cannot reach the server", () => HttpResponse.error()],
    ["is refused", () => HttpResponse.json({ message: "Invalid origin" }, { status: 403 })],
  ])("gives the user back when a sign-out %s", async (_, answer) => {
    serveSession(createSession({ user: { id: "user-1" } }));
    serveReads();
    server.use(http.post(`${authUrl}/sign-out`, answer));
    const { result } = renderHook(() => useSignInMethodReads(), { wrapper: ServerUser });
    await waitFor(() => expect(result.current.session.data?.user.id).toBe("user-1"));

    await act(() => expect(result.current.signOut.mutateAsync()).rejects.toThrow());

    expect(result.current.principal).toEqual({ userId: "user-1", isPending: false });
  });

  it("keeps asking for nothing when only the clean-up after a sign-out fails", async () => {
    const session = serveSession(createSession({ user: { id: "user-1" } }));
    const { passkeys, accounts } = serveReads();
    vi.mocked(revalidateAuth).mockRejectedValueOnce(new Error("Server action failed"));
    const { result } = renderHook(() => useSignInMethodReads(), { wrapper: ServerUser });
    await waitFor(() => expect(result.current.session.data?.user.id).toBe("user-1"));
    await waitFor(() => expect(accounts).toHaveBeenCalledOnce());

    session.hold();
    await act(() => expect(result.current.signOut.mutateAsync()).rejects.toThrow());
    await waitFor(() => expect(result.current.session.isRefetching).toBe(true));

    expect(result.current.principal).toEqual({ userId: undefined, isPending: true });
    expect(passkeys).toHaveBeenCalledOnce();
    expect(accounts).toHaveBeenCalledOnce();
  });
});
