import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures.ts";
import { dismissCookieBanner, locale, seedEmail } from "../helpers.ts";
import { appName, authorization, issuer, resource, withOAuthApp } from "../oauth-fixtures.ts";

const fieldApp = "Field Data Collector";
const fieldResource = new URL("/brapi/v2", issuer).href;
const readScope = "openid openjii:read";
const fullScope = `${readScope} profile offline_access`;
const readPermission =
  "Can read what you can open in openJII, including your name, email address and results of draft runs you start in the editor";
const permissions = [
  readPermission,
  "Can see your name and, if you have one, your profile picture",
  "Stays connected after you sign out",
];

test.use({ timezoneId: "UTC" });

async function openSecurity(page: Page, layout: "desktop" | "mobile") {
  await page.goto(`/${locale}/platform`, { waitUntil: "networkidle" });
  if (layout === "mobile") await page.getByRole("button", { name: "Toggle Sidebar" }).click();
  await page.getByRole("button", { name: seedEmail }).click();
  await page.getByRole("menuitem", { name: "Account" }).click();
  if (layout === "mobile") await page.getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("tab", { name: "Security" }).click();
}

async function approve(
  page: Page,
  name: string,
  redirectUri: string,
  flow: ReturnType<typeof authorization>,
) {
  await page.goto(flow.url);
  await dismissCookieBanner(page);
  await expect(page.getByRole("heading", { name: `Connect ${name}` })).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL(`${redirectUri}?**`);
  const callback = new URL(page.url()).searchParams;
  expect(callback.get("state")).toBe(flow.state);
  const code = callback.get("code");
  if (!code) throw new Error("The app did not receive an authorization code");
  return code;
}

test("lists approved apps and disconnects one until the researcher approves it again", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing browser base URL");
  const redirectUri = new URL(`/${locale}/login`, baseURL).href;
  await page.route(`${redirectUri}**`, (route) => route.fulfill({ body: "App callback" }));

  await withOAuthApp(redirectUri, async (clientId, approvalCreatedAt) => {
    await withOAuthApp(
      redirectUri,
      async (fieldClientId) => {
        const flow = authorization(clientId, redirectUri, fullScope);
        const code = await approve(page, appName, redirectUri, flow);
        const token = await fetch(`${issuer}/oauth2/token`, {
          method: "POST",
          body: new URLSearchParams({
            grant_type: "authorization_code",
            client_id: clientId,
            redirect_uri: redirectUri,
            resource,
            code,
            code_verifier: flow.verifier,
          }),
        });
        expect(token.status).toBe(200);
        const grant: unknown = await token.json();
        if (
          !grant ||
          typeof grant !== "object" ||
          !("refresh_token" in grant) ||
          typeof grant.refresh_token !== "string" ||
          !("expires_in" in grant)
        ) {
          throw new Error("The app did not receive a refresh token and expiration");
        }
        expect(grant.expires_in).toBe(900);

        await approve(
          page,
          fieldApp,
          redirectUri,
          authorization(fieldClientId, redirectUri, readScope, fieldResource),
        );
        await openSecurity(page, "desktop");
        const card = page.getByRole("region", { name: "Connected apps" });
        const disconnectName = /Disconnect .*Research Notebook.*connected on/;
        const disconnect = card.getByRole("button", { name: disconnectName });
        const appRow = card.getByRole("listitem").filter({
          has: page.getByRole("button", { name: disconnectName }),
        });
        await expect(appRow.getByText(appName, { exact: true })).toBeVisible();
        const dateFormat = new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        });
        const day = dateFormat.format(await approvalCreatedAt());
        await expect(appRow.getByText(`Connected on ${day}`)).toBeVisible();
        for (const permission of permissions) {
          await expect(appRow.getByText(permission, { exact: true })).toBeVisible();
        }
        const fieldDisconnect = card.getByRole("button", {
          name: /Disconnect .*Field Data Collector.*connected on/,
        });
        await expect(fieldDisconnect).toBeVisible();

        await disconnect.press("Enter");
        const dialog = page.getByRole("alertdialog", { name: "Disconnect app?" });
        await expect(dialog).toHaveAccessibleDescription(
          new RegExp(`You connected ${appName} on ${day}`),
        );
        const cancel = dialog.getByRole("button", { name: "Cancel" });
        await expect(cancel).toBeFocused();
        await cancel.press("Enter");
        await expect(disconnect).toBeFocused();

        await disconnect.click();
        await dialog.getByRole("button", { name: "Disconnect" }).click();
        await expect(dialog).toHaveCount(0);
        await expect(disconnect).toHaveCount(0);
        await expect(fieldDisconnect).toBeFocused();

        const refresh = await fetch(`${issuer}/oauth2/token`, {
          method: "POST",
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: clientId,
            refresh_token: grant.refresh_token,
            resource,
          }),
        });
        expect(refresh.status).toBe(400);
        expect(await refresh.json()).toMatchObject({ error: "invalid_grant" });

        await approve(page, appName, redirectUri, authorization(clientId, redirectUri, fullScope));
        await openSecurity(page, "desktop");
        const reapprovedDay = dateFormat.format(await approvalCreatedAt());
        await expect(appRow.getByText(`Connected on ${reapprovedDay}`)).toBeVisible();
        await expect(fieldDisconnect).toBeVisible();
      },
      { name: fieldApp, resourceUrl: fieldResource },
    );
  });
});

test("wraps the name and read permission at 390 px and never queues an offline disconnect", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing browser base URL");
  await page.setViewportSize({ width: 390, height: 844 });
  const redirectUri = new URL(`/${locale}/login`, baseURL).href;
  await page.route(`${redirectUri}**`, (route) => route.fulfill({ body: "App callback" }));
  const name = "FieldNotebook".repeat(12);
  const actionName = /Disconnect .*FieldNotebook.*connected on/;
  let removals = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url() === `${issuer}/oauth2/delete-consent`) {
      removals++;
    }
  });

  await withOAuthApp(
    redirectUri,
    async (clientId) => {
      await approve(page, name, redirectUri, authorization(clientId, redirectUri, readScope));
      await openSecurity(page, "mobile");
      const card = page.getByRole("region", { name: "Connected apps" });
      for (const label of [name, readPermission]) {
        const text = card.getByText(label, { exact: true });
        await expect(text).toBeVisible();
        const wrap = await text.evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const lines = [...range.getClientRects()];
          return {
            rows: new Set(lines.map((line) => line.top)).size,
            end: Math.max(...lines.map((line) => line.right)),
            viewport: window.innerWidth,
          };
        });
        expect(wrap.rows).toBeGreaterThan(1);
        expect(wrap.end).toBeLessThanOrEqual(wrap.viewport);
      }

      const disconnect = card.getByRole("button", { name: actionName });
      await disconnect.click();
      const dialog = page.getByRole("alertdialog", { name: "Disconnect app?" });
      const confirm = dialog.getByRole("button", { name: "Disconnect", exact: true });
      await context.setOffline(true);
      try {
        await confirm.click();
        await expect(dialog.getByRole("alert")).toHaveText(
          "Could not disconnect the app. Please try again.",
        );
        await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
        await dialog.getByRole("button", { name: "Cancel" }).click();
      } finally {
        await context.setOffline(false);
      }

      await expect(disconnect).toBeVisible();
      expect(removals).toBe(0);
      await disconnect.click();
      await confirm.click();
      await expect(card.getByText("No apps are connected to your account.")).toBeVisible();
      expect(removals).toBe(1);
      await expect(card.getByRole("heading", { name: "Connected apps" })).toBeFocused();
    },
    { name },
  );
});
