import { createOAuthApproval, createSession } from "@/test/factories";
import { server } from "@/test/msw/server";
import {
  act,
  createTestQueryClient,
  render,
  renderHook,
  screen,
  userEvent,
  waitFor,
  within,
} from "@/test/test-utils";
import { onlineManager } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { I18nextProvider } from "react-i18next";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type {
  PrincipalProvider as PrincipalProviderComponent,
  BrowserPrincipalProvider as BrowserPrincipalProviderComponent,
} from "~/components/auth/principal-context";
import { env } from "~/env";
import type { connectedAppsKey as getConnectedAppsKey } from "~/hooks/auth/useConnectedApps/useConnectedApps";

import type { useSession as useAuthSession } from "@repo/auth/client";
import { createInstance } from "@repo/i18n/client";
import deAccount from "@repo/i18n/locales/de-DE/account.json";
import deCommon from "@repo/i18n/locales/de-DE/common.json";
import deNotifications from "@repo/i18n/locales/de-DE/notifications.json";
import account from "@repo/i18n/locales/en-US/account.json";
import common from "@repo/i18n/locales/en-US/common.json";
import notifications from "@repo/i18n/locales/en-US/notifications.json";
import nlAccount from "@repo/i18n/locales/nl-NL/account.json";
import nlCommon from "@repo/i18n/locales/nl-NL/common.json";
import nlNotifications from "@repo/i18n/locales/nl-NL/notifications.json";

import type { ConnectedAppsCard as ConnectedAppsCardComponent } from "./connected-apps-card";

vi.unmock("@repo/auth/client");
vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");
vi.unmock("@/hooks/useLocale");

const i18n = createInstance();
const authUrl = `${env.NEXT_PUBLIC_API_URL}/api/v1/auth`;
const historyUrl = `${env.NEXT_PUBLIC_API_URL}/api/v1/agent-changes/disconnected`;
const approvalsUrl = `${authUrl}/oauth2/get-consents`;
const disconnectUrl = `${authUrl}/oauth2/delete-consent`;
const notebook = "Research Notebook";
const fieldApp = "Field Data Collector";
const empty = "No apps are connected to your account.";

let ConnectedAppsCard: typeof ConnectedAppsCardComponent;
let PrincipalProvider: typeof PrincipalProviderComponent;
let BrowserPrincipalProvider: typeof BrowserPrincipalProviderComponent;
let connectedAppsKey: typeof getConnectedAppsKey;
let useSession: typeof useAuthSession;

beforeAll(async () => {
  ({ useSession } = await import("@repo/auth/client"));
  ({ PrincipalProvider, BrowserPrincipalProvider } = await import(
    "~/components/auth/principal-context"
  ));
  ({ connectedAppsKey } = await import("~/hooks/auth/useConnectedApps/useConnectedApps"));
  ({ ConnectedAppsCard } = await import("./connected-apps-card"));
  await i18n.init({
    lng: "en-US",
    resources: {
      "de-DE": { account: deAccount, common: deCommon, notifications: deNotifications },
      "en-US": { account, common, notifications },
      "nl-NL": { account: nlAccount, common: nlCommon, notifications: nlNotifications },
    },
    interpolation: { escapeValue: false },
  });
});

beforeEach(async () => {
  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => HttpResponse.json(createSession())));
  const session = renderHook(() => useSession());
  await act(() => session.result.current.refetch());
  session.unmount();
});

function showCard(translations = i18n, queryClient = createTestQueryClient()) {
  return {
    ...render(
      <I18nextProvider i18n={translations}>
        <ConnectedAppsCard />
      </I18nextProvider>,
      { queryClient },
    ),
    queryClient,
  };
}

function mountApps(...apps: [ReturnType<typeof createOAuthApproval>, string | null][]) {
  server.use(
    http.get(approvalsUrl, () =>
      HttpResponse.json(apps.map(([approval, appName]) => ({ ...approval, appName }))),
    ),
  );
}

function disconnectLabel(name: string, date = "Jul 1, 2026") {
  return `Disconnect \u2068${name}\u2069, connected on ${date}`;
}

async function openDisconnect(
  user: ReturnType<typeof userEvent.setup>,
  name = notebook,
  date?: string,
) {
  await user.click(await screen.findByRole("button", { name: disconnectLabel(name, date) }));
  return within(screen.getByRole("alertdialog", { name: "Disconnect app?" }));
}

it("shows loading while the list is pending and then the empty state", async () => {
  const list = Promise.withResolvers<Response>();
  const requested = vi.fn();
  server.use(
    http.get(approvalsUrl, () => {
      requested();
      return list.promise;
    }),
  );
  showCard();

  await waitFor(() => expect(requested).toHaveBeenCalled());
  expect(screen.getByRole("status")).toHaveTextContent("Loading connected apps");
  list.resolve(HttpResponse.json([]));
  expect(await screen.findByText(empty)).toBeVisible();
});

it("lists an app with its maker's name, connection date and every permission described on the approval screen", async () => {
  mountApps([
    createOAuthApproval({
      scopes: ["openid", "profile", "offline_access", "openjii:read"],
    }),
    notebook,
  ]);
  showCard();

  expect(await screen.findByText(notebook)).toBeVisible();
  expect(screen.getByText("Connected on Jul 1, 2026")).toBeVisible();
  expect(
    screen.getByText(
      "Can read what you can open in openJII, including your name and email address",
    ),
  ).toBeVisible();
  expect(screen.getByText(common.auth.consent.profile)).toBeVisible();
  expect(screen.getByText(common.auth.consent.offlineAccess)).toBeVisible();
});

it.each([
  [
    "de-DE",
    "Verbunden am 1. Juli 2026",
    "Darf lesen, was Sie in openJII öffnen können, einschließlich Ihres Namens und Ihrer E-Mail-Adresse",
  ],
  [
    "nl-NL",
    "Gekoppeld op 1 jul 2026",
    "Kan lezen wat je in openJII kunt openen, inclusief je naam en e-mailadres",
  ],
])("formats the connection date and permissions in %s", async (locale, date, permission) => {
  const translations = i18n.cloneInstance();
  await translations.changeLanguage(locale);
  mountApps([createOAuthApproval(), notebook]);
  showCard(translations);

  expect(await screen.findByText(date)).toBeVisible();
  expect(screen.getByText(permission)).toBeVisible();
});

it("keeps each app's permissions on its own row and uses plain copy when no permission has a description", async () => {
  const unknown = "other:permission";
  mountApps(
    [createOAuthApproval(), notebook],
    [createOAuthApproval({ scopes: [unknown] }), fieldApp],
  );
  showCard();

  const card = within(screen.getByTestId("connected-apps-card"));
  const notebookAction = await card.findByRole("button", { name: disconnectLabel(notebook) });
  const fieldAction = card.getByRole("button", { name: disconnectLabel(fieldApp) });
  expect(notebookAction.closest("li")).toHaveTextContent(common.auth.consent.read);
  expect(fieldAction.closest("li")).toHaveTextContent("Permission details are unavailable.");
  expect(fieldAction.closest("li")).not.toHaveTextContent(common.auth.consent.read);
  expect(card.queryByText(unknown)).not.toBeInTheDocument();
});

it.each([null, "\u202e \u2069"])(
  "uses the unnamed app label for a missing or control-only name %#",
  async (name) => {
    const unavailable = createOAuthApproval();
    const named = createOAuthApproval();
    mountApps([unavailable, name], [named, notebook]);
    showCard();

    expect(await screen.findByRole("button", { name: disconnectLabel("An app") })).toBeVisible();
    expect(screen.getByText(notebook)).toBeVisible();
    expect(screen.queryByText(unavailable.clientId)).not.toBeInTheDocument();
  },
);

it("retries the session after a 503 without a cached principal before requesting approvals", async () => {
  const user = userEvent.setup();
  const session = renderHook(() => useSession());
  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => HttpResponse.json(null)));
  await act(() => session.result.current.refetch());
  const lookup = Promise.withResolvers<Response>();
  const list = vi.fn(() => HttpResponse.json([]));
  server.use(
    http.get(`${authUrl}/get-session`, () => lookup.promise),
    http.get(approvalsUrl, list),
  );
  const pending = session.result.current.refetch();
  await waitFor(() => expect(session.result.current.isPending).toBe(true));
  showCard();
  expect(screen.getByRole("status")).toHaveTextContent("Loading connected apps");
  await act(async () => {
    lookup.resolve(new HttpResponse(null, { status: 503 }));
    await pending;
  });

  expect(screen.getByRole("alert")).toHaveTextContent("Could not load your connected apps.");
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(list).not.toHaveBeenCalled();
  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => HttpResponse.json(createSession())));
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(empty)).toBeVisible();
  expect(list).toHaveBeenCalledOnce();
});

it("keeps denied approvals hidden across a pending and then failed session recheck until success", async () => {
  const user = userEvent.setup();
  const session = renderHook(() => useSession());
  const list = vi.fn(() => HttpResponse.json([{ ...createOAuthApproval(), appName: notebook }]));
  server.use(http.get(approvalsUrl, list));
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { staleTime: 30_000 } });
  showCard(i18n, queryClient);
  await openDisconnect(user);
  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => new HttpResponse(null, { status: 403 })));
  await act(() => session.result.current.refetch());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();

  const recheck = Promise.withResolvers<Response>();
  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => recheck.promise));
  const pending = session.result.current.refetch();
  await waitFor(() => expect(session.result.current.isRefetching).toBe(true));
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
  await act(async () => {
    recheck.resolve(new HttpResponse(null, { status: 503 }));
    await pending;
  });
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
  expect(list).toHaveBeenCalledOnce();

  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => HttpResponse.json(createSession())));
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(notebook)).toBeVisible();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("keeps denied data hidden if the platform remounts during a session outage", async () => {
  const user = userEvent.setup();
  const session = renderHook(() => useSession());
  mountApps([createOAuthApproval(), notebook]);
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { staleTime: 30_000 } });
  function securityTab(open: boolean) {
    return (
      <I18nextProvider i18n={i18n}>
        <BrowserPrincipalProvider>
          {open ? (
            <PrincipalProvider userId="user-1" sessionId="session-1">
              <ConnectedAppsCard />
            </PrincipalProvider>
          ) : (
            <p>FAQ</p>
          )}
        </BrowserPrincipalProvider>
      </I18nextProvider>
    );
  }
  const { rerender } = render(securityTab(true), { queryClient });
  expect(await screen.findByText(notebook)).toBeVisible();
  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => new HttpResponse(null, { status: 403 })));
  await act(() => session.result.current.refetch());
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => new HttpResponse(null, { status: 503 })));
  await act(() => session.result.current.refetch());
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();

  rerender(securityTab(false));
  expect(screen.getByText("FAQ")).toBeVisible();
  rerender(securityTab(true));
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();

  const next = createSession({ user: { id: "user-2" }, session: { id: "session-2" } });
  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => HttpResponse.json(next)));
  mountApps([createOAuthApproval({ userId: next.user.id }), fieldApp]);
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(fieldApp)).toBeVisible();
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
});

it("offers a retry when the list fails", async () => {
  server.use(http.get(approvalsUrl, () => new HttpResponse(null, { status: 503 })));
  const user = userEvent.setup();
  showCard();

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your connected apps.");
  mountApps();
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(empty)).toBeVisible();
});

it("keeps a loaded list and its open dialog on a temporary list refresh failure", async () => {
  const approval = createOAuthApproval();
  mountApps([approval, notebook]);
  const { queryClient } = showCard();
  const user = userEvent.setup();
  const dialog = await openDisconnect(user);
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  server.use(http.get(approvalsUrl, () => new HttpResponse(null, { status: 503 })));
  await act(() => queryClient.refetchQueries({ queryKey: connectedAppsKey(approval.userId) }));

  expect(cancel).toHaveFocus();
  expect(dialog.getByText(notebook)).toBeVisible();
  await user.click(cancel);
  expect(screen.getByText(notebook)).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each([401, 403])("hides stale approvals when a list refresh returns %s", async (status) => {
  const approval = createOAuthApproval();
  mountApps([approval, notebook]);
  const { queryClient } = showCard();
  const user = userEvent.setup();
  await openDisconnect(user);
  server.use(http.get(approvalsUrl, () => new HttpResponse(null, { status })));
  await act(() => queryClient.refetchQueries({ queryKey: connectedAppsKey(approval.userId) }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your connected apps.");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
  mountApps();
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(empty)).toBeVisible();
});

it("lets the researcher cancel the confirmation without disconnecting the app", async () => {
  mountApps([createOAuthApproval(), notebook]);
  const received = vi.fn();
  server.use(http.post(disconnectUrl, received));
  const user = userEvent.setup();
  showCard();

  const dialog = await openDisconnect(user);
  expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
    /You connected Research Notebook on Jul 1, 2026.*already sent may still finish.*check the item before trying again.*Basic read access ends within 15 minutes/,
  );
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.getByText(notebook)).toBeVisible();
  expect(received).not.toHaveBeenCalled();
});

it.each([200, 404])(
  "waits for disconnect and removes only that row after status %s",
  async (status) => {
    const approval = createOAuthApproval();
    mountApps([approval, notebook], [createOAuthApproval(), fieldApp]);
    const response = Promise.withResolvers<Response>();
    const submitted = vi.fn();
    server.use(
      http.post(disconnectUrl, async ({ request }) => {
        submitted(await request.json());
        return response.promise;
      }),
    );
    const user = userEvent.setup();
    showCard();

    const dialog = await openDisconnect(user);
    await user.click(dialog.getByRole("button", { name: "Disconnect" }));
    expect(await dialog.findByRole("button", { name: "Disconnecting…" })).toBeDisabled();
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await waitFor(() => expect(submitted).toHaveBeenCalledExactlyOnceWith({ id: approval.id }));
    response.resolve(
      status === 404
        ? HttpResponse.json({ error: "not_found", error_description: "no consent" }, { status })
        : new HttpResponse(null, { status }),
    );

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByText(notebook)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: disconnectLabel(fieldApp) })).toHaveFocus(),
    );
  },
);

it("reports a failed disconnect and keeps the app", async () => {
  mountApps([createOAuthApproval(), notebook]);
  server.use(http.post(disconnectUrl, () => new HttpResponse(null, { status: 503 })));
  const user = userEvent.setup();
  showCard();

  const dialog = await openDisconnect(user);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent(
    "Could not disconnect the app. Please try again.",
  );
  expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
  expect(dialog.getByRole("button", { name: "Disconnect" })).toBeEnabled();
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText(notebook)).toBeVisible();
});

it("keeps the confirmation actionable if both disconnect and the follow-up read fail", async () => {
  mountApps([createOAuthApproval(), notebook]);
  const user = userEvent.setup();
  showCard();
  const dialog = await openDisconnect(user);
  const failure = () => new HttpResponse(null, { status: 500 });
  server.use(http.post(disconnectUrl, failure), http.get(approvalsUrl, failure));
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));

  expect(await dialog.findByRole("alert")).toHaveTextContent(
    "Could not disconnect the app. Please try again.",
  );
  expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
  expect(dialog.getByText(notebook)).toBeVisible();
  server.use(http.post(disconnectUrl, () => new HttpResponse(null, { status: 200 })));
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  expect(await screen.findByText(empty)).toBeVisible();
});

it("lets the user retry without waiting for reconnect when the recovery read goes offline", async () => {
  const approval = createOAuthApproval();
  mountApps([approval, notebook]);
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: 3, staleTime: 30_000 } });
  const user = userEvent.setup();
  showCard(i18n, queryClient);
  const dialog = await openDisconnect(user);
  const confirm = dialog.getByRole("button", { name: "Disconnect" });
  const remove = vi.fn(() => HttpResponse.error());
  const reconcile = vi.fn(() => {
    onlineManager.setOnline(false);
    return HttpResponse.error();
  });
  server.use(http.post(disconnectUrl, remove), http.get(approvalsUrl, reconcile));
  try {
    await user.click(confirm);
    expect(await dialog.findByRole("alert", {}, { timeout: 1500 })).toHaveTextContent(
      "Could not disconnect the app. Please try again.",
    );
    expect(onlineManager.isOnline()).toBe(false);
    expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(confirm).toBeEnabled();
    expect(reconcile).toHaveBeenCalledOnce();
    await user.click(confirm);
    await waitFor(() => expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus());
    expect(queryClient.isMutating()).toBe(0);
    expect(remove).toHaveBeenCalledOnce();
  } finally {
    mountApps([approval, notebook]);
    act(() => onlineManager.setOnline(true));
  }
  expect(remove).toHaveBeenCalledOnce();
  const retry = vi.fn(() => new HttpResponse(null, { status: 200 }));
  server.use(http.post(disconnectUrl, retry));
  await user.click(confirm);
  expect(await screen.findByText(empty)).toBeVisible();
  expect(retry).toHaveBeenCalledOnce();
});

it("drops the confirmation if reconciliation returns another account's approvals", async () => {
  mountApps([createOAuthApproval(), notebook]);
  const user = userEvent.setup();
  showCard();
  const dialog = await openDisconnect(user);
  server.use(http.post(disconnectUrl, () => new HttpResponse(null, { status: 500 })));
  mountApps([createOAuthApproval({ userId: "another-user" }), fieldApp]);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your connected apps.");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
  expect(screen.queryByText(fieldApp)).not.toBeInTheDocument();
});

it("rejects a repeated page instead of looping or displaying a partial list", async () => {
  const page = Array.from({ length: 100 }, (_, index) => ({
    ...createOAuthApproval({ id: String(index).padStart(3, "0") }),
    appName: notebook,
  }));
  const list = vi.fn(() => HttpResponse.json(page));
  server.use(http.get(approvalsUrl, list));
  showCard();

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your connected apps.");
  expect(list).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
});

it("explains an approval for sign-in only", async () => {
  mountApps([createOAuthApproval({ scopes: ["openid"] }), notebook]);
  showCard();

  expect(await screen.findByText(common.auth.consent.signIn)).toBeVisible();
  expect(screen.queryByText(common.auth.consent.read)).not.toBeInTheDocument();
});

it("lists and disconnects an app beyond the first page", async () => {
  const first = Array.from({ length: 100 }, (_, index) =>
    createOAuthApproval({ id: String(index).padStart(3, "0") }),
  );
  const last = createOAuthApproval({ id: "100" });
  const disconnect = vi.fn<(id: unknown) => void>();
  const cursors = vi.fn<(cursor: string | null) => void>();
  server.use(
    http.get(approvalsUrl, ({ request }) => {
      const after = new URL(request.url).searchParams.get("after");
      cursors(after);
      return HttpResponse.json(
        after
          ? [{ ...last, appName: fieldApp }]
          : first.map((approval, index) => ({
              ...approval,
              appName: `App ${index}`,
            })),
      );
    }),
    http.post(disconnectUrl, async ({ request }) => {
      disconnect(await request.json());
      return new HttpResponse(null, { status: 200 });
    }),
  );

  const user = userEvent.setup();
  showCard();
  const dialog = await openDisconnect(user, fieldApp);
  expect(cursors.mock.calls).toEqual([[null], ["099"]]);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  await waitFor(() => expect(disconnect).toHaveBeenCalledWith({ id: last.id }));
});

it("distinguishes apps with the same name and connection date", async () => {
  const alpha = createOAuthApproval({ clientId: "https://alpha.example/client.json" });
  const beta = createOAuthApproval({ clientId: "https://beta.example/client.json" });
  mountApps([alpha, notebook], [beta, `Research\u202e Notebook`]);
  const user = userEvent.setup();
  showCard();

  const first = `${notebook} (${alpha.clientId})`;
  const second = `${notebook} (${beta.clientId})`;
  expect(await screen.findByText(first)).toBeVisible();
  expect(await screen.findByText(second)).toBeVisible();
  await openDisconnect(user, second);
  expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
    expect.stringContaining(second),
  );
});

it.each([notebook, null])("distinguishes rows named %s by the connection date", async (name) => {
  mountApps(
    [createOAuthApproval(), name],
    [createOAuthApproval({ createdAt: new Date(2026, 6, 4, 12) }), name],
  );
  const user = userEvent.setup();
  showCard();
  const displayed = name ?? "An app";

  expect(await screen.findByRole("button", { name: disconnectLabel(displayed) })).toBeVisible();
  await openDisconnect(user, displayed, "Jul 4, 2026");
  expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
    expect.stringContaining(`You connected ${displayed} on Jul 4, 2026`),
  );
});

it("isolates a right-to-left name in the row, the accessible button name and the dialog", async () => {
  const name = "دفتر البحث";
  mountApps([createOAuthApproval(), name]);
  const user = userEvent.setup();
  showCard();

  expect((await screen.findByText(name)).tagName).toBe("BDI");
  await openDisconnect(user, name);
  const dialog = screen.getByRole("alertdialog");
  expect(within(dialog).getByText(name).tagName).toBe("BDI");
  expect(dialog).toHaveAccessibleDescription(expect.stringContaining(`${name} on Jul 1, 2026`));
});

it("focuses the card heading after removing the last row", async () => {
  mountApps([createOAuthApproval(), notebook]);
  server.use(http.post(disconnectUrl, () => new HttpResponse(null, { status: 200 })));
  const user = userEvent.setup();
  showCard();

  const dialog = await openDisconnect(user);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  expect(await screen.findByText(empty)).toBeVisible();
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Connected apps" })).toHaveFocus(),
  );
});

it("sends one removal for two activations before the button can rerender", async () => {
  mountApps([createOAuthApproval(), notebook]);
  const response = Promise.withResolvers<Response>();
  const submitted = vi.fn();
  server.use(
    http.post(disconnectUrl, () => {
      submitted();
      return response.promise;
    }),
  );
  const user = userEvent.setup();
  showCard();

  const dialog = await openDisconnect(user);
  const confirm = dialog.getByRole("button", { name: "Disconnect" });
  act(() => {
    confirm.click();
    confirm.click();
  });
  expect(await dialog.findByRole("button", { name: "Disconnecting…" })).toBeDisabled();
  await waitFor(() => expect(submitted).toHaveBeenCalledOnce());
  response.resolve(new HttpResponse(null, { status: 200 }));
  expect(await screen.findByText(empty)).toBeVisible();
  expect(submitted).toHaveBeenCalledOnce();
});

it("keeps the list and focused confirmation available throughout a visibility recheck", async () => {
  const recheck = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  mountApps([createOAuthApproval(), notebook]);
  const user = userEvent.setup();
  showCard();
  const dialog = await openDisconnect(user);
  const confirm = dialog.getByRole("button", { name: "Disconnect" });
  await user.tab();
  expect(confirm).toHaveFocus();

  server.use(
    http.get(`${authUrl}/get-session`, () => {
      started.resolve();
      return recheck.promise;
    }),
  );
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await started.promise;
  });
  const card = within(screen.getByTestId("connected-apps-card"));
  expect(card.getByText(notebook)).toBeVisible();
  expect(dialog.getByText(notebook)).toBeVisible();
  expect(confirm).toHaveFocus();
  expect(confirm).toBeEnabled();
  expect(confirm).not.toHaveAttribute("aria-disabled", "true");
  expect(screen.queryByText("Loading connected apps")).not.toBeInTheDocument();

  recheck.resolve(HttpResponse.json(createSession()));
  await user.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: disconnectLabel(notebook) })).toHaveFocus(),
  );
});

it.each([
  ["a network error", () => HttpResponse.error()],
  ["a service outage", () => new HttpResponse(null, { status: 503 })],
] as const)(
  "retains the dialog, focus and loaded approvals after %s during a session refresh",
  async (_, fail) => {
    mountApps([createOAuthApproval(), notebook]);
    const user = userEvent.setup();
    const session = renderHook(() => useSession());
    showCard();
    const dialog = await openDisconnect(user);
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    server.use(http.get(historyUrl, () => HttpResponse.json([])));
    server.use(http.get(`${authUrl}/get-session`, fail));
    await act(() => session.result.current.refetch());

    expect(cancel).toHaveFocus();
    expect(dialog.getByText(notebook)).toBeVisible();
    expect(dialog.getByRole("button", { name: "Disconnect" })).toBeEnabled();
    await user.click(cancel);
    expect(screen.getByText(notebook)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);

it.each([
  ["sign-out", () => HttpResponse.json(null)],
  ["a refused session check", () => new HttpResponse(null, { status: 403 })],
] as const)("hides the dialog and approvals on %s", async (_, reply) => {
  const approval = createOAuthApproval();
  mountApps([approval, notebook]);
  const user = userEvent.setup();
  const session = renderHook(() => useSession());
  showCard();
  await openDisconnect(user);

  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, reply));
  await act(() => session.result.current.refetch());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: disconnectLabel(notebook) })).not.toBeInTheDocument();
});

it("keeps an in-flight disconnect unavailable across a same-account session recheck", async () => {
  const approval = createOAuthApproval();
  const removal = Promise.withResolvers<Response>();
  const recheck = Promise.withResolvers<Response>();
  const submitted = vi.fn();
  mountApps([approval, notebook]);
  server.use(
    http.post(disconnectUrl, () => {
      submitted();
      return removal.promise;
    }),
  );
  const user = userEvent.setup();
  const session = renderHook(() => useSession());
  showCard();

  const dialog = await openDisconnect(user);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  await waitFor(() => expect(submitted).toHaveBeenCalledOnce());

  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => recheck.promise));
  act(() => {
    void session.result.current.refetch();
  });
  await waitFor(() => expect(session.result.current.isRefetching).toBe(true));
  expect(dialog.getByRole("button", { name: "Disconnecting…" })).toBeDisabled();
  expect(dialog.getByText(notebook)).toBeVisible();

  recheck.resolve(HttpResponse.json(createSession()));
  await waitFor(() => expect(session.result.current.isRefetching).toBe(false));
  expect(dialog.getByText(notebook)).toBeVisible();
  const action = dialog.getByRole("button", { name: "Disconnecting…" });
  expect(action).toBeDisabled();
  await user.click(action);
  expect(screen.getByRole("alertdialog")).toBeVisible();
  expect(submitted).toHaveBeenCalledOnce();

  removal.resolve(new HttpResponse(null, { status: 200 }));
  expect(await screen.findByText(empty)).toBeVisible();
  expect(submitted).toHaveBeenCalledOnce();
});

it("drops the old account's pending disconnect and its late failure when the account changes", async () => {
  const alice = createSession({ user: { id: "alice", email: "alice@example.test" } });
  const bob = createSession({
    user: { id: "bob", email: "bob@example.test" },
    session: { id: "session-bob" },
  });
  const aliceApproval = createOAuthApproval({ userId: alice.user.id });
  const bobApproval = createOAuthApproval({ userId: bob.user.id });
  const removal = Promise.withResolvers<Response>();
  const recheck = Promise.withResolvers<Response>();
  const submitted = vi.fn<(body: unknown) => void>();
  mountApps([aliceApproval, notebook]);
  server.use(
    http.get(`${authUrl}/get-session`, () => HttpResponse.json(alice)),
    http.post(disconnectUrl, async ({ request }) => {
      const body: unknown = await request.json();
      submitted(body);
      if (body && typeof body === "object" && "id" in body && body.id === aliceApproval.id) {
        return removal.promise;
      }
      return new HttpResponse(null, { status: 200 });
    }),
  );
  const user = userEvent.setup();
  const session = renderHook(() => useSession());
  await act(() => session.result.current.refetch());
  showCard();

  const dialog = await openDisconnect(user);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  await waitFor(() => expect(submitted).toHaveBeenCalledExactlyOnceWith({ id: aliceApproval.id }));

  server.use(http.get(historyUrl, () => HttpResponse.json([])));
  server.use(http.get(`${authUrl}/get-session`, () => recheck.promise));
  act(() => {
    void session.result.current.refetch();
  });
  await waitFor(() => expect(session.result.current.isRefetching).toBe(true));
  expect(dialog.getByRole("button", { name: "Disconnecting…" })).toBeDisabled();
  expect(dialog.getByText(notebook)).toBeVisible();
  mountApps([bobApproval, fieldApp]);
  recheck.resolve(HttpResponse.json(bob));

  const action = await screen.findByRole("button", { name: disconnectLabel(fieldApp) });
  expect(action).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Disconnecting…" })).not.toBeInTheDocument();
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();

  const bobDialog = await openDisconnect(user, fieldApp);
  removal.resolve(new HttpResponse(null, { status: 503 }));
  await user.click(bobDialog.getByRole("button", { name: "Disconnect" }));
  expect(await screen.findByText(empty)).toBeVisible();
  expect(submitted.mock.calls).toEqual([[{ id: aliceApproval.id }], [{ id: bobApproval.id }]]);
  expect(
    screen.queryByText("Could not disconnect the app. Please try again."),
  ).not.toBeInTheDocument();
});

it("refetches after a route 404 and keeps showing the app if it still exists", async () => {
  const approval = createOAuthApproval();
  mountApps([approval, notebook]);
  const list = vi.fn(() => HttpResponse.json([{ ...approval, appName: notebook }]));
  server.use(
    http.get(approvalsUrl, list),
    http.post(disconnectUrl, () =>
      HttpResponse.json({ message: "Route missing" }, { status: 404 }),
    ),
  );
  const user = userEvent.setup();
  showCard();

  const dialog = await openDisconnect(user);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  expect(await screen.findByText("Could not disconnect the app. Please try again.")).toBeVisible();
  expect(dialog.getByRole("button", { name: "Disconnect" })).toBeEnabled();
  expect(list).toHaveBeenCalledTimes(2);
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText(notebook)).toBeVisible();
});

it("refetches after an interrupted request and removes the row if the server already did", async () => {
  mountApps([createOAuthApproval(), notebook]);
  server.use(
    http.post(disconnectUrl, () => {
      mountApps();
      return HttpResponse.error();
    }),
  );
  const user = userEvent.setup();
  showCard();

  const dialog = await openDisconnect(user);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  expect(await screen.findByText(empty)).toBeVisible();
  expect(
    screen.queryByText("Could not disconnect the app. Please try again."),
  ).not.toBeInTheDocument();
});

it("cancels a list read that overlapped the removal and never restores the old row", async () => {
  const approval = createOAuthApproval();
  mountApps([approval, notebook]);
  const removal = Promise.withResolvers<Response>();
  const oldList = Promise.withResolvers<Response>();
  const requestStarted = Promise.withResolvers<Request>();
  server.use(http.post(disconnectUrl, () => removal.promise));
  const user = userEvent.setup();
  const { queryClient } = showCard();

  const dialog = await openDisconnect(user);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  expect(dialog.getByRole("button", { name: "Disconnecting…" })).toBeDisabled();
  server.use(
    http.get(approvalsUrl, ({ request }) => {
      requestStarted.resolve(request);
      return oldList.promise;
    }),
  );
  const refetch = queryClient.refetchQueries({ queryKey: connectedAppsKey(approval.userId) });
  const request = await requestStarted.promise;
  removal.resolve(new HttpResponse(null, { status: 200 }));

  expect(await screen.findByText(empty)).toBeVisible();
  expect(request.signal.aborted).toBe(true);
  oldList.resolve(HttpResponse.json([approval]));
  await refetch;
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
});

it("rejects foreign approvals and drops old data when another tab signs in", async () => {
  const alice = createSession({ user: { id: "alice", email: "alice@example.test" } });
  const bob = createSession({
    user: { id: "bob", email: "bob@example.test" },
    session: { id: "session-bob" },
  });
  const aliceApproval = { ...createOAuthApproval({ userId: alice.user.id }), appName: notebook };
  const bobApproval = { ...createOAuthApproval({ userId: bob.user.id }), appName: fieldApp };
  const aliceKey = connectedAppsKey(alice.user.id);
  const bobKey = connectedAppsKey(bob.user.id);
  const sessionReply = Promise.withResolvers<Response>();
  const flipStarted = Promise.withResolvers<void>();
  const delayedList = Promise.withResolvers<Response>();
  const oldReadStarted = Promise.withResolvers<Request>();
  let switching = false;
  server.use(
    http.get(`${authUrl}/get-session`, () => {
      if (!switching) return HttpResponse.json(alice);
      flipStarted.resolve();
      return sessionReply.promise;
    }),
    http.get(approvalsUrl, () => HttpResponse.json([switching ? bobApproval : aliceApproval])),
  );
  const session = renderHook(() => useSession());
  await act(() => session.result.current.refetch());
  const { queryClient } = showCard();
  const user = userEvent.setup();
  await openDisconnect(user);

  switching = true;
  await act(() => queryClient.refetchQueries({ queryKey: aliceKey }));
  const card = within(screen.getByTestId("connected-apps-card"));
  expect(await card.findByRole("alert")).toBeVisible();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(card.queryByText(notebook)).not.toBeInTheDocument();
  expect(card.queryByText(fieldApp)).not.toBeInTheDocument();

  server.use(
    http.get(approvalsUrl, ({ request }) => {
      oldReadStarted.resolve(request);
      return delayedList.promise;
    }),
  );
  const lateRead = queryClient.refetchQueries({ queryKey: aliceKey });
  const oldRequest = await oldReadStarted.promise;
  const sessionCheck = session.result.current.refetch();
  await act(() => flipStarted.promise);
  expect(card.queryByText(notebook)).not.toBeInTheDocument();
  expect(card.queryByText(fieldApp)).not.toBeInTheDocument();
  server.use(http.get(approvalsUrl, () => HttpResponse.json([bobApproval])));
  await act(async () => {
    sessionReply.resolve(HttpResponse.json(bob));
    await sessionCheck;
  });
  expect(await screen.findByText(fieldApp)).toBeVisible();
  expect(oldRequest.signal.aborted).toBe(true);
  delayedList.resolve(HttpResponse.json([aliceApproval]));
  await lateRead;
  expect(screen.queryByText(notebook)).not.toBeInTheDocument();
  expect(queryClient.getQueryData(aliceKey) ?? null).toBeNull();
  expect(queryClient.getQueryData(bobKey)).toMatchObject([{ id: bobApproval.id }]);
});

it("loads changes on demand and shows the app, operation, time and outcome across pages", async () => {
  const app = createOAuthApproval({
    scopes: ["openjii:read", "openjii:api:read", "openjii:write", "openjii:api:write"],
  });
  mountApps([app, notebook]);
  const user = userEvent.setup();
  const entry = {
    id: crypto.randomUUID(),
    userId: app.userId,
    clientId: app.clientId,
    clientName: notebook,
    operation: "workbooks.anotherEdit",
    outcome: "succeeded",
    createdAt: "2026-07-02T10:00:00.000Z",
    requestId: crypto.randomUUID(),
  };
  const requests: string[] = [];
  server.use(
    http.get(`${env.NEXT_PUBLIC_API_URL}/api/v1/agent-changes/writes`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params.get("clientId") ?? "");
      const page = Number(params.get("page"));
      const items =
        page === 1
          ? [entry]
          : ["pending", "partial", "failed"].map((outcome) => ({
              ...entry,
              id: crypto.randomUUID(),
              outcome,
            }));
      return HttpResponse.json({ items, totalCount: 8, page, pageSize: 5, totalPages: 2 });
    }),
  );
  showCard();
  expect(await screen.findByText("Can write")).toBeVisible();
  expect(requests).toEqual([]);
  await user.click(screen.getByText("Recent changes"));
  expect(await screen.findByText(entry.operation)).toBeVisible();
  expect(screen.getByText("Research Notebook on your behalf")).toBeVisible();
  expect(screen.getByText("Succeeded")).toBeVisible();
  expect(document.querySelector("time")).toHaveAttribute("datetime", entry.createdAt);
  await user.click(screen.getByRole("button", { name: "Older" }));
  expect(await screen.findByText("Outcome unknown")).toBeVisible();
  expect(screen.getByText("Partially completed")).toBeVisible();
  expect(screen.getByText("Failed")).toBeVisible();
  expect(screen.queryByText("Succeeded")).toBeNull();
  expect(screen.getByRole("button", { name: "Older" })).toBeDisabled();
  expect(requests).toEqual([app.clientId, app.clientId]);
  await user.click(screen.getByRole("button", { name: "Newer" }));
  expect(await screen.findByText("Succeeded")).toBeVisible();
  expect(screen.getByRole("button", { name: "Newer" })).toBeDisabled();
});

it.each(["userId", "clientId"] as const)(
  "hides activity with a different %s and lets the researcher retry",
  async (field) => {
    const app = createOAuthApproval();
    mountApps([app, notebook]);
    const user = userEvent.setup();
    const url = `${env.NEXT_PUBLIC_API_URL}/api/v1/agent-changes/writes`;
    server.use(
      http.get(url, () =>
        HttpResponse.json({
          items: [{ userId: app.userId, clientId: app.clientId, [field]: "other" }],
        }),
      ),
    );
    showCard();
    expect(await screen.findByText("No write access")).toBeVisible();
    await user.click(screen.getByText("Recent changes"));
    expect(await screen.findByText("Could not load recent changes.")).toBeVisible();
    server.use(http.get(url, () => HttpResponse.json({ items: [], totalPages: 0 })));
    await user.click(screen.getByRole("button", { name: /retry|try again/i }));
    expect(await screen.findByText("No changes in the past 90 days.")).toBeVisible();
  },
);

it("hides disconnected apps from a different account and retries for the current one", async () => {
  const { userId, clientId } = createOAuthApproval();
  const client = { userId, clientId, clientName: notebook };
  mountApps();
  server.use(http.get(historyUrl, () => HttpResponse.json([{ ...client, userId: "other" }])));
  showCard();
  expect(await screen.findByText("Could not load recent changes.")).toBeVisible();
  expect(screen.queryByText(notebook)).toBeNull();

  server.use(http.get(historyUrl, () => HttpResponse.json([client])));
  await userEvent.setup().click(screen.getByRole("button", { name: /retry|try again/i }));
  expect(await screen.findByText(notebook)).toBeVisible();
});

it.each([
  [`\u202e${notebook}\u2069`, notebook],
  ["\u2066 \u200b\u202e", "An app"],
])(
  "shows the disconnected app and original operation without bidi controls %#",
  async (clientName, label) => {
    const app = createOAuthApproval();
    mountApps();
    server.use(
      http.get(historyUrl, () =>
        HttpResponse.json([{ userId: app.userId, clientId: app.clientId, clientName }]),
      ),
      http.get(`${env.NEXT_PUBLIC_API_URL}/api/v1/agent-changes/writes`, () =>
        HttpResponse.json({
          items: [
            {
              id: crypto.randomUUID(),
              userId: app.userId,
              clientId: app.clientId,
              clientName: "\u202e",
              operation: "unknown.operation",
              requestId: crypto.randomUUID(),
              createdAt: "2026-07-02T10:00:00.000Z",
              outcome: "succeeded",
            },
          ],
          totalPages: 1,
        }),
      ),
    );
    showCard();
    expect(await screen.findByText("Recently disconnected")).toBeVisible();
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Disconnect / })).toBeNull();
    await userEvent.setup().click(screen.getByText("Recent changes"));
    expect(await screen.findByText("unknown.operation")).toBeVisible();
    expect(screen.getByText("An app on your behalf")).toBeVisible();
  },
);

it("hides the badge while writes are disabled and keeps access to earlier activity", async () => {
  const app = createOAuthApproval({ scopes: ["openjii:read"] });
  server.use(
    http.get(approvalsUrl, () =>
      HttpResponse.json([{ ...app, appName: notebook, writesEnabled: false }]),
    ),
  );
  showCard();
  expect(await screen.findByText(notebook)).toBeVisible();
  expect(screen.queryByText("Can write")).toBeNull();
  expect(screen.queryByText("No write access")).toBeNull();
  expect(screen.getByText("Recent changes")).toBeVisible();
});

it("distinguishes the original read approval from broader API reads and changes", async () => {
  const narrow = createOAuthApproval({ scopes: ["openjii:read"] });
  const api = createOAuthApproval({
    scopes: ["openjii:read", "openjii:api:read", "openjii:write", "openjii:api:write"],
  });
  mountApps([narrow, notebook], [api, fieldApp]);
  showCard();
  expect(await screen.findByText("Can write")).toBeVisible();
  expect(screen.getByText("No write access")).toBeVisible();
  expect(screen.getAllByText(common.auth.consent.apiRead)).toHaveLength(1);
  expect(screen.getAllByText(common.auth.consent.apiWrite)).toHaveLength(1);
});
