import { render, screen, within } from "@/test/test-utils";
import { I18nextProvider, useTranslation } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Notification } from "@repo/api/domains/notification/notification.schema";
import * as translations from "@repo/i18n";
import common from "@repo/i18n/locales/en-US/common.json";

import english from "../../../../packages/i18n/locales/en-US/notifications.json";
import { NotificationRow } from "./notification-row";

const ORGANIZATION_ID = "00000000-0000-4000-8000-0000000000bb";

function moved(organizationKind: string): Notification {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    type: "resource_moved_organization",
    category: "experiments_and_resources",
    actor: { id: "00000000-0000-4000-8000-0000000000aa", name: "Ada Lovelace" },
    resource: { type: "macro", id: "00000000-0000-4000-8000-0000000000bb" },
    params: { resourceName: "Leaf Spectra", organizationName: "Ada's workspace", organizationKind },
    readAt: null,
    createdAt: "2026-10-19T09:00:00.000Z",
  };
}

function aboutOrganization(
  type: Notification["type"],
  params: Record<string, string>,
): Notification {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    type,
    category: "membership_and_access",
    actor: { id: "00000000-0000-4000-8000-0000000000aa", name: "Ada Lovelace" },
    resource: { type: "organization", id: ORGANIZATION_ID },
    params: { organizationName: "Photosynthesis Lab", ...params },
    readAt: null,
    createdAt: "2026-10-20T09:00:00.000Z",
  };
}

function passkeyAdded(params: Record<string, string>): Notification {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    type: "passkey_added",
    category: "account_security",
    actor: null,
    resource: null,
    params,
    readAt: null,
    createdAt: "2026-10-27T09:00:00.000Z",
  };
}

function calibrationAwaiting(params: Record<string, string>): Notification {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    type: "calibration_run_awaiting_approval",
    category: "devices_and_calibration",
    actor: { id: "00000000-0000-4000-8000-0000000000aa", name: "Ada Lovelace" },
    resource: { type: "device", id: "00000000-0000-4000-8000-0000000000cc" },
    params: { deviceName: "Greenhouse 3 MiniPAR", ...params },
    readAt: null,
    createdAt: "2026-12-18T09:00:00.000Z",
  };
}

async function renderRow(notification: Notification, layout: "feed" | "rail" = "feed") {
  const { createInstance } = await vi.importActual<typeof translations>("@repo/i18n");
  const i18n = createInstance();
  await i18n.init({
    lng: "en-US",
    defaultNS: "notifications",
    resources: { "en-US": { common, notifications: english } },
    interpolation: { escapeValue: false },
  });
  vi.spyOn(translations, "useTranslation").mockImplementation(
    (ns = "notifications", options = {}) => useTranslation(ns, options),
  );
  return render(
    <I18nextProvider i18n={i18n}>
      <NotificationRow notification={notification} onOpen={vi.fn()} layout={layout} />
    </I18nextProvider>,
  );
}

describe("NotificationRow", () => {
  afterEach(() => vi.restoreAllMocks());

  it("says a move into a personal workspace went to their personal workspace", async () => {
    await renderRow(moved("personal"));

    expect(
      screen.getByText("Ada Lovelace moved Leaf Spectra to their personal workspace"),
    ).toBeInTheDocument();
  });

  it("calls an actor with no name Someone rather than leaving a blank", async () => {
    await renderRow({
      ...moved("personal"),
      actor: { id: "00000000-0000-4000-8000-0000000000aa", name: " " },
    });

    expect(
      screen.getByText("Someone moved Leaf Spectra to their personal workspace"),
    ).toBeInTheDocument();
  });

  it("names the organization a resource moved into", async () => {
    await renderRow({
      ...moved("organization"),
      params: {
        resourceName: "Leaf Spectra",
        organizationName: "Field Station North",
        organizationKind: "organization",
      },
    });

    expect(
      screen.getByText("Ada Lovelace moved Leaf Spectra to Field Station North"),
    ).toBeInTheDocument();
  });

  it.each([
    ["owner", "Ada Lovelace made you an owner of Photosynthesis Lab"],
    ["admin", "Ada Lovelace made you an admin of Photosynthesis Lab"],
    ["member", "Ada Lovelace made you a member of Photosynthesis Lab"],
  ])("words a role change to %s in prose", async (role, message) => {
    const { container } = await renderRow(aboutOrganization("organization_role_changed", { role }));

    expect(within(container).getByText(message)).toBeInTheDocument();
  });

  it("falls back to the stored role for a token it has no copy for", async () => {
    const { container } = await renderRow(
      aboutOrganization("organization_role_changed", { role: "auditor" }),
    );

    expect(
      within(container).getByText("Ada Lovelace made you auditor in Photosynthesis Lab"),
    ).toBeInTheDocument();
  });

  it("opens the organization from a role change", async () => {
    const { container } = await renderRow(
      aboutOrganization("organization_role_changed", { role: "admin" }),
    );

    expect(within(container).getByRole("link")).toHaveAttribute(
      "href",
      expect.stringMatching(new RegExp(`/platform/organizations/${ORGANIZATION_ID}$`)),
    );
  });

  it("renders a removal with nothing to open", async () => {
    const { container } = await renderRow(aboutOrganization("organization_membership_removed", {}));

    expect(
      within(container).getByText("Ada Lovelace removed you from Photosynthesis Lab"),
    ).toBeInTheDocument();
    expect(within(container).queryByRole("link")).not.toBeInTheDocument();
    expect(within(container).getByRole("button")).toBeInTheDocument();
  });

  it("opens the members page from an accepted invitation", async () => {
    const { container } = await renderRow(
      aboutOrganization("organization_invitation_accepted", {}),
    );

    expect(
      within(container).getByText("Ada Lovelace accepted your invitation to Photosynthesis Lab"),
    ).toBeInTheDocument();
    expect(within(container).getByRole("link")).toHaveAttribute(
      "href",
      expect.stringMatching(new RegExp(`/platform/organizations/${ORGANIZATION_ID}/members$`)),
    );
  });

  it("names the table a failed upload was headed for", async () => {
    await renderRow({
      ...moved("organization"),
      type: "data_upload_failed",
      category: "data_jobs",
      actor: null,
      resource: { type: "experiment", id: "00000000-0000-4000-8000-0000000000cc" },
      params: { experimentName: "Drought trial", tableName: "leaf_traits" },
    });

    expect(
      screen.getByText("Your upload of leaf_traits to Drought trial failed"),
    ).toBeInTheDocument();
  });

  it.each([
    [{}, "Your upload to Drought trial is ready to query"],
    [
      { skippedCount: "1" },
      "Your upload to Drought trial is ready to query, with one file left out",
    ],
    [
      { skippedCount: "3" },
      "Your upload to Drought trial is ready to query, with 3 files left out",
    ],
  ])("says how many files a completed upload left out, given %o", async (skipped, copy) => {
    await renderRow({
      ...moved("organization"),
      type: "data_upload_completed",
      category: "data_jobs",
      actor: null,
      resource: { type: "experiment", id: "00000000-0000-4000-8000-0000000000cc" },
      params: { experimentName: "Drought trial", skippedFiles: "plot_1.csv — no rows", ...skipped },
    });

    expect(screen.getByText(copy)).toBeInTheDocument();
  });

  it("names the passkey that was added", async () => {
    await renderRow(passkeyAdded({ passkeyName: "Google Password Manager" }));

    expect(
      screen.getByText("A new passkey, Google Password Manager, was added to your account"),
    ).toBeInTheDocument();
  });

  it("leaves the name out for a passkey added without one", async () => {
    await renderRow(passkeyAdded({}));

    expect(screen.getByText("A new passkey was added to your account")).toBeInTheDocument();
  });

  it("names the calibration of a waiting run", async () => {
    await renderRow(calibrationAwaiting({ definitionName: "PAR sweep" }));

    expect(
      screen.getByText("A PAR sweep calibration of Greenhouse 3 MiniPAR is waiting for approval"),
    ).toBeInTheDocument();
  });

  it("leaves the calibration's name out for a manager who cannot open it", async () => {
    await renderRow(calibrationAwaiting({}));

    expect(
      screen.getByText("A calibration of Greenhouse 3 MiniPAR is waiting for approval"),
    ).toBeInTheDocument();
  });

  it("names both addresses of a change and opens Security", async () => {
    const { container } = await renderRow({
      ...passkeyAdded({ previousEmail: "amara@knust.edu.gh", newEmail: "amara@wur.nl" }),
      type: "email_address_changed",
    });

    expect(
      within(container).getByText(
        "Your email address was changed from amara@knust.edu.gh to amara@wur.nl.",
      ),
    ).toBeInTheDocument();
    expect(within(container).getByRole("link")).toHaveAttribute(
      "href",
      expect.stringMatching(/\/platform\/account\/security$/),
    );
  });

  it("shows a connected app's permissions and links to Security", async () => {
    await renderRow({
      ...passkeyAdded({ appName: "Research Notebook", readAccess: "true", writeAccess: "true" }),
      type: "app_connected",
    });

    const link = screen.getByRole("link", { name: /Research Notebook/ });
    expect(link).toHaveTextContent(
      "Research Notebook was connected to your openJII account. Can read what you can open in openJII. Can make changes you approve",
    );
    expect(link).toHaveAttribute("href", "/en-US/platform/account/security");
  });

  it("describes a disconnect when the app has no name and links to Security", async () => {
    await renderRow({ ...passkeyAdded({}), type: "app_disconnected" });

    const link = screen.getByRole("link", {
      name: /An app was disconnected from your openJII account/,
    });
    expect(link).toHaveAttribute("href", "/en-US/platform/account/security");
  });

  it("marks only newly approved API changes as new", async () => {
    await renderRow({
      ...passkeyAdded({
        appName: "Research Notebook",
        grantedScopes: "openjii:read openjii:api:read openjii:write openjii:api:write",
        addedScopes: "openjii:write openjii:api:write",
      }),
      type: "app_connected",
    });
    const link = screen.getByRole("link");
    const added = common.auth.consent.newPermission;
    expect(link).toHaveTextContent(added.replace("{{permission}}", common.auth.consent.apiWrite));
    expect(link).not.toHaveTextContent(added.replace("{{permission}}", common.auth.consent.write));
  });

  it.each([undefined, "offline_access"])(
    "uses the consent copy for current permissions, with additions %s",
    async (addedScopes) => {
      await renderRow({
        ...passkeyAdded({
          appName: "Research Notebook",
          grantedScopes: "openid openjii:read openjii:write offline_access",
          ...(addedScopes ? { addedScopes } : {}),
        }),
        type: "app_connected",
      });

      const link = screen.getByRole("link");
      expect(link).toHaveTextContent(common.auth.consent.read);
      expect(link).toHaveTextContent(common.auth.consent.write);
      expect(link).toHaveTextContent(common.auth.consent.signIn);
      const offline = common.auth.consent.offlineAccess;
      const newOffline = common.auth.consent.newPermission.replace("{{permission}}", offline);
      expect(link).toHaveTextContent(addedScopes ? newOffline : offline);
      if (!addedScopes) expect(link).not.toHaveTextContent(newOffline);
    },
  );

  it.each([
    ["feed", "W".repeat(160)],
    ["rail", "Research Notebook ".repeat(9).trim()],
  ] as const)("shows the full app name in the %s", async (layout, appName) => {
    await renderRow({ ...passkeyAdded({ appName }), type: "app_disconnected" }, layout);

    expect(screen.getByRole("link")).toHaveTextContent(
      `${appName} was disconnected from your openJII account`,
    );
  });

  it.each(["Field", "Lab"])("distinguishes an app by its %s suffix", async (suffix) => {
    const appName = `Research Notebook for crop trials ${suffix}`;
    await renderRow({ ...passkeyAdded({ appName }), type: "app_connected" });

    expect(screen.getByRole("link")).toHaveTextContent(
      `${appName} was connected to your openJII account`,
    );
  });

  it("only shows permissions with the granted marker", async () => {
    await renderRow({
      ...passkeyAdded({ appName: "Research Notebook", readAccess: "false", writeAccess: "true" }),
      type: "app_connected",
    });

    const link = screen.getByRole("link");
    expect(link).toHaveTextContent("Can make changes you approve");
    expect(link).not.toHaveTextContent("Can read what you can open in openJII");
  });
});
