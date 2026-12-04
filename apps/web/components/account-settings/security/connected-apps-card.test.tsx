import { createOAuthApproval, createSession } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { I18nextProvider } from "react-i18next";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { env } from "~/env";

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
import { Toaster } from "@repo/ui/components/toaster";

import type { ConnectedAppsCard as ConnectedAppsCardComponent } from "./connected-apps-card";

vi.unmock("@repo/auth/client");
vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");
vi.unmock("@repo/ui/hooks/use-toast");
vi.unmock("@/hooks/useLocale");

const i18n = createInstance();
const authUrl = `${env.NEXT_PUBLIC_API_URL}/api/v1/auth`;
const approvalsUrl = `${authUrl}/oauth2/get-consents`;
const namesUrl = `${authUrl}/oauth2/public-client`;
const disconnectUrl = `${authUrl}/oauth2/delete-consent`;
const notebook = "Research Notebook";
const fieldApp = "Field Data Collector";
const empty = "No apps are connected to your account.";

let ConnectedAppsCard: typeof ConnectedAppsCardComponent;

beforeAll(async () => {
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

beforeEach(() => {
  server.use(http.get(`${authUrl}/get-session`, () => HttpResponse.json(createSession())));
});

function showCard(translations = i18n) {
  return render(
    <I18nextProvider i18n={translations}>
      <ConnectedAppsCard />
      <Toaster />
    </I18nextProvider>,
  );
}

function mountApps(...apps: [ReturnType<typeof createOAuthApproval>, string][]) {
  const names = new Map(apps.map(([approval, name]) => [approval.clientId, name]));
  server.use(
    http.get(approvalsUrl, () => HttpResponse.json(apps.map(([approval]) => approval))),
    http.get(namesUrl, ({ request }) => {
      const name = names.get(new URL(request.url).searchParams.get("client_id") ?? "");
      return name
        ? HttpResponse.json({ client_name: name })
        : new HttpResponse(null, { status: 404 });
    }),
  );
}

async function openDisconnect(user: ReturnType<typeof userEvent.setup>, name = notebook) {
  await user.click(await screen.findByRole("button", { name: `Disconnect ${name}` }));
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
      scopes: ["openid", "profile", "offline_access", "openjii:read", "openjii:write"],
    }),
    notebook,
  ]);
  showCard();

  expect(await screen.findByText(notebook)).toBeVisible();
  expect(screen.getByText("Connected on Jul 1, 2026")).toBeVisible();
  expect(screen.getByText(common.auth.consent.read)).toBeVisible();
  expect(screen.getByText(common.auth.consent.write)).toBeVisible();
  expect(screen.getByText(common.auth.consent.profile)).toBeVisible();
  expect(screen.getByText(common.auth.consent.offlineAccess)).toBeVisible();
});

it.each([
  ["de-DE", "Verbunden am 1. Juli 2026", deCommon.auth.consent.read],
  ["nl-NL", "Gekoppeld op 1 jul 2026", nlCommon.auth.consent.read],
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
  const notebookAction = await card.findByRole("button", { name: `Disconnect ${notebook}` });
  const fieldAction = card.getByRole("button", { name: `Disconnect ${fieldApp}` });
  expect(notebookAction.closest("li")).toHaveTextContent(common.auth.consent.read);
  expect(fieldAction.closest("li")).toHaveTextContent("Permission details are unavailable.");
  expect(fieldAction.closest("li")).not.toHaveTextContent(common.auth.consent.read);
  expect(card.queryByText(unknown)).not.toBeInTheDocument();
});

it("uses the unnamed app label if one name request fails and displays the other app", async () => {
  const unavailable = createOAuthApproval();
  const named = createOAuthApproval();
  server.use(
    http.get(approvalsUrl, () => HttpResponse.json([unavailable, named])),
    http.get(namesUrl, ({ request }) =>
      new URL(request.url).searchParams.get("client_id") === named.clientId
        ? HttpResponse.json({ client_name: notebook })
        : new HttpResponse(null, { status: 500 }),
    ),
  );
  showCard();

  expect(await screen.findByRole("button", { name: "Disconnect An app" })).toBeVisible();
  expect(screen.getByText(notebook)).toBeVisible();
  expect(screen.queryByText(unavailable.clientId)).not.toBeInTheDocument();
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

it("lets the researcher cancel the confirmation without disconnecting the app", async () => {
  mountApps([createOAuthApproval(), notebook]);
  const received = vi.fn();
  server.use(http.post(disconnectUrl, received));
  const user = userEvent.setup();
  showCard();

  const dialog = await openDisconnect(user);
  expect(dialog.getByText(/Research Notebook will lose access/)).toBeVisible();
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
    response.resolve(new HttpResponse(null, { status }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByText(notebook)).not.toBeInTheDocument();
    expect(screen.getByText(fieldApp)).toBeVisible();
  },
);

it("reports a failed disconnect and keeps the app", async () => {
  mountApps([createOAuthApproval(), notebook]);
  server.use(http.post(disconnectUrl, () => new HttpResponse(null, { status: 503 })));
  const user = userEvent.setup();
  showCard();

  const dialog = await openDisconnect(user);
  await user.click(dialog.getByRole("button", { name: "Disconnect" }));
  expect(await screen.findByText("Could not disconnect the app. Please try again.")).toBeVisible();
  expect(dialog.getByRole("button", { name: "Disconnect" })).toBeEnabled();
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText(notebook)).toBeVisible();
});
