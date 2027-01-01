import { createExperimentAccess, createPasskey, createSession } from "@/test/factories";
import { server } from "@/test/msw/server";
import {
  act,
  AllProviders,
  createTestQueryClient,
  fireEvent,
  screen,
  waitFor,
} from "@/test/test-utils";
import type { QueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { revalidateAuth as RevalidateAuth } from "~/app/actions/revalidate";
import { env } from "~/env";

import { contract } from "@repo/api/contract";
import type { authClient as AuthClient } from "@repo/auth/client";
import type { Session } from "@repo/auth/types";

vi.unmock("@repo/auth/client");

vi.mock("~/components/experiment-overview/experiment-title", () => ({
  ExperimentTitle: ({ name }: { name: string }) => <h1>{name}</h1>,
}));

const authUrl = `${env.NEXT_PUBLIC_API_URL}/api/v1/auth`;
const controlUrl = `${env.NEXT_PUBLIC_API_URL}/control`;

async function loadModules() {
  const [
    { BrowserPrincipalProvider, PrincipalProvider, usePrincipal },
    { ExperimentLayoutShell },
    { useAccountInfo },
    { useAgentWrites },
    { useApiKeys },
    { useConnectedApps },
    { useDisconnectedApps },
    { useLinkedAccounts },
    { usePasskeys },
    { useNotificationPreferences },
    { useSignOut },
  ] = await Promise.all([
    import("./principal-context"),
    import("@/components/experiment-overview/experiment-layout-shell"),
    import("~/hooks/auth/useAccountInfo/useAccountInfo"),
    import("~/hooks/auth/useAgentWrites/useAgentWrites"),
    import("~/hooks/auth/useApiKeys/useApiKeys"),
    import("~/hooks/auth/useConnectedApps/useConnectedApps"),
    import("~/hooks/auth/useDisconnectedApps/useDisconnectedApps"),
    import("~/hooks/auth/useLinkedAccounts/useLinkedAccounts"),
    import("~/hooks/auth/usePasskeys/usePasskeys"),
    import("~/hooks/notifications/useNotificationPreferences/useNotificationPreferences"),
    import("~/hooks/auth/useSignOut/useSignOut"),
  ]);

  function Reads() {
    useAccountInfo("github-row", true);
    useAgentWrites("app-1", 1);
    useApiKeys();
    useConnectedApps();
    useDisconnectedApps();
    useLinkedAccounts();
    usePasskeys();
    useNotificationPreferences();
    return null;
  }

  function Page() {
    const [remounts, setRemounts] = useState(0);
    const principal = usePrincipal();
    const signOut = useSignOut();
    // Goes out whoever is signed in, which proves that a focus did ask for reads.
    useQuery({ queryKey: ["control"], queryFn: () => fetch(controlUrl).then((r) => r.json()) });

    return (
      <>
        <Reads key={remounts} />
        <button onClick={() => setRemounts((count) => count + 1)}>Mount again</button>
        <button onClick={() => signOut.mutate()}>Sign out</button>
        <output aria-label="Sign-out">{signOut.status}</output>
        <output aria-label="Principal">{JSON.stringify(principal)}</output>
        <ExperimentLayoutShell>
          <input aria-label="Notes" />
        </ExperimentLayoutShell>
      </>
    );
  }

  return function Platform({ queryClient }: { queryClient: QueryClient }) {
    return (
      <AllProviders queryClient={queryClient}>
        <BrowserPrincipalProvider>
          <PrincipalProvider userId="user-1" sessionId="session-1">
            <Page />
          </PrincipalProvider>
        </BrowserPrincipalProvider>
      </AllProviders>
    );
  };
}

let Platform: Awaited<ReturnType<typeof loadModules>>;
let authClient: typeof AuthClient;
let revalidateAuth: typeof RevalidateAuth;
let release: (() => void)[] = [];

// Better Auth keeps the session in a module-level store, so each test gets a fresh client,
// created after MSW has patched `fetch`. The first one also transforms the page's modules,
// which a loaded runner needs more than the default time for.
beforeEach(async () => {
  vi.resetModules();
  const { useParams, usePathname } = await import("next/navigation");
  vi.mocked(useParams).mockReturnValue({ id: "exp-1" });
  vi.mocked(usePathname).mockReturnValue("/en-US/platform/experiments/exp-1");
  ({ authClient } = await import("@repo/auth/client"));
  ({ revalidateAuth } = await import("~/app/actions/revalidate"));
  Platform = await loadModules();
}, 30_000);

afterEach(() => {
  for (const settle of release) settle();
  release = [];
});

/** Answers with `first` until `hold` keeps the next answers open for a test to give. */
function holdable<T>(first: T, whenLeftOpen: T) {
  let answer: Promise<T> = Promise.resolve(first);
  return {
    answer: () => answer,
    hold() {
      const held = Promise.withResolvers<T>();
      answer = held.promise;
      release.push(() => held.resolve(whenLeftOpen));
      return held.resolve;
    },
  };
}

const signedOut = () => HttpResponse.json({ success: true });
const personsReads = [
  "/api/v1/agent-changes/disconnected",
  "/api/v1/agent-changes/writes",
  "/api/v1/auth/account-info",
  "/api/v1/auth/api-key/list",
  "/api/v1/auth/list-accounts",
  "/api/v1/auth/oauth2/get-consents",
  "/api/v1/auth/passkey/list-user-passkeys",
  "/api/v1/experiments/exp-1/access",
  "/api/v1/notifications/preferences",
];

function serve() {
  const session = holdable<Session | null>(createSession(), null);
  const signOut = holdable<() => Response>(signedOut, signedOut);
  const signOutRequest = vi.fn();
  const control = vi.fn();
  const reads: string[] = [];
  const note = (url: string) => reads.push(new URL(url).pathname);
  const read = (body: object, status?: number) => (info: { request: Request }) => {
    note(info.request.url);
    return HttpResponse.json(body, { status });
  };
  const noted = (body: object) => (call: { url: string }) => {
    note(call.url);
    return body;
  };

  server.use(
    http.get(`${authUrl}/get-session`, async () => HttpResponse.json(await session.answer())),
    http.post(`${authUrl}/sign-out`, async () => {
      signOutRequest();
      return (await signOut.answer())();
    }),
    http.get(controlUrl, () => {
      control();
      return HttpResponse.json({});
    }),
    // A profile that was read stays fresh for an hour; only a failed one is asked for again.
    http.get(`${authUrl}/account-info`, read({ message: "Access token not found" }, 400)),
    http.get(`${authUrl}/api-key/list`, read({ apiKeys: [], total: 0 })),
    http.get(`${authUrl}/list-accounts`, read([])),
    http.get(`${authUrl}/oauth2/get-consents`, read([])),
    http.get(`${authUrl}/passkey/list-user-passkeys`, read([createPasskey()])),
  );
  server.mount(contract.agentWrites.listDisconnectedApps, { body: noted([]) });
  server.mount(contract.agentWrites.listAgentWrites, {
    body: noted({ items: [], page: 1, pageSize: 5, totalCount: 0, totalPages: 0 }),
  });
  server.mount(contract.experiments.getExperimentAccess, {
    body: noted(createExperimentAccess({ experiment: { id: "exp-1" } })),
  });
  server.mount(contract.notifications.getNotificationPreferences, {
    body: noted({ preferences: [] }),
  });

  return { session, signOut, signOutRequest, control, reads };
}

async function openPage(requests: ReturnType<typeof serve>) {
  const queryClient = createTestQueryClient();
  render(<Platform queryClient={queryClient} />);
  const settled = () => waitFor(() => expect(queryClient.isFetching()).toBe(0));

  await screen.findByLabelText("Notes");
  await settled();
  expect(new Set(requests.reads)).toEqual(new Set(personsReads));

  return {
    settled,
    /** Mounts the reads afresh and focuses the window, then lists what went out. */
    async readsAskedFor() {
      const before = requests.reads.length;
      fireEvent.click(screen.getByRole("button", { name: "Mount again" }));
      requests.control.mockClear();
      fireEvent(window, new Event("visibilitychange"));
      await waitFor(() => expect(requests.control).toHaveBeenCalled());
      await settled();
      return requests.reads.slice(before);
    },
  };
}

const principal = () => screen.getByLabelText("Principal").textContent;
const signOutStatus = () => screen.getByLabelText("Sign-out").textContent;
const clickSignOut = () => fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
const signIn = () => act(() => authClient.$store.notify("$sessionSignal"));

describe("a sign-out on the platform", () => {
  it.each([
    ["cannot reach the server", () => HttpResponse.error()],
    ["is refused", () => HttpResponse.json({ message: "Invalid origin" }, { status: 403 })],
  ])("reads nothing while it runs and costs nothing when it %s", async (_, failure) => {
    const requests = serve();
    const page = await openPage(requests);
    const notes = screen.getByLabelText("Notes");
    fireEvent.change(notes, { target: { value: "Leaf 12 wilted" } });

    const answer = requests.signOut.hold();
    clickSignOut();
    await waitFor(() => expect(requests.signOutRequest).toHaveBeenCalledOnce());

    expect(await page.readsAskedFor()).toEqual([]);
    expect(signOutStatus()).toBe("pending");
    expect(screen.getByLabelText("Notes")).toBe(notes);
    expect(notes).toHaveValue("Leaf 12 wilted");

    answer(failure);
    await waitFor(() => expect(signOutStatus()).toBe("error"));
    await page.settled();

    expect(new Set(await page.readsAskedFor())).toEqual(new Set(personsReads));
    expect(screen.getByLabelText("Notes")).toBe(notes);
    expect(notes).toHaveValue("Leaf 12 wilted");
  });

  it("reads nothing when it starts before the browser's session has loaded", async () => {
    const requests = serve();
    requests.session.hold();
    const page = await openPage(requests);

    requests.signOut.hold();
    clickSignOut();
    await waitFor(() => expect(requests.signOutRequest).toHaveBeenCalledOnce());

    expect(await page.readsAskedFor()).toEqual([]);
    expect(screen.getByLabelText("Notes")).toBeInTheDocument();
  });

  it("reads nothing once it has succeeded, before and after the session has ended", async () => {
    const requests = serve();
    const page = await openPage(requests);

    const endSession = requests.session.hold();
    clickSignOut();
    await waitFor(() => expect(signOutStatus()).toBe("success"));

    expect(await page.readsAskedFor()).toEqual([]);
    expect(principal()).toBe(JSON.stringify({ userId: "user-1", isPending: true }));

    endSession(null);
    await waitFor(() => expect(principal()).toBe(JSON.stringify({ isPending: true })));
    expect(await page.readsAskedFor()).toEqual([]);
  });

  it("reads again on a page that was not left once somebody has signed in", async () => {
    const requests = serve();
    const page = await openPage(requests);
    const endSession = requests.session.hold();
    clickSignOut();
    await waitFor(() => expect(signOutStatus()).toBe("success"));
    endSession(null);
    await waitFor(() => expect(principal()).toBe(JSON.stringify({ isPending: true })));

    requests.session.hold()(createSession({ session: { id: "session-2" } }));
    signIn();

    await waitFor(() =>
      expect(principal()).toBe(JSON.stringify({ userId: "user-1", isPending: false })),
    );
    expect(new Set(await page.readsAskedFor())).toEqual(new Set(personsReads));
    expect(await screen.findByLabelText("Notes")).toBeInTheDocument();
  });

  it("lets the page go once the session has ended when its clean-up fails", async () => {
    const requests = serve();
    const page = await openPage(requests);
    vi.mocked(revalidateAuth).mockRejectedValueOnce(new Error("Server action failed"));

    const endSession = requests.session.hold();
    clickSignOut();
    await waitFor(() => expect(signOutStatus()).toBe("error"));

    expect(await page.readsAskedFor()).toEqual([]);

    endSession(null);
    await waitFor(() => expect(principal()).toBe(JSON.stringify({ isPending: false })));
  });
});
