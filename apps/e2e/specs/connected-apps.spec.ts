import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures.ts";
import { dismissCookieBanner, locale } from "../helpers.ts";
import { appName, authorization, issuer, resource, withOAuthApp } from "../oauth-fixtures.ts";

const fieldApp = "Field Data Collector";
const fieldResource = new URL("/brapi/v2", issuer).href;
const readScope = "openid openjii:read";
const fullScope = `${readScope} profile offline_access openjii:write`;
const permissions = [
  "Can read what you can open in openJII",
  "Can make changes you approve",
  "Can see your name and, if you have one, your profile picture",
  "Stays connected after you sign out",
];

test.use({ timezoneId: "UTC" });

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

  await withOAuthApp(redirectUri, async (clientId) => {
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
        await page.goto(`/${locale}/platform/account`);
        await page.getByRole("tab", { name: "Security" }).click();
        const card = page.getByTestId("connected-apps-card");
        const disconnect = card.getByRole("button", { name: `Disconnect ${appName}` });
        const appRow = card.getByRole("listitem").filter({
          has: page.getByRole("button", { name: `Disconnect ${appName}` }),
        });
        await expect(appRow.getByText(appName, { exact: true })).toBeVisible();
        const day = new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date());
        await expect(appRow.getByText(`Connected on ${day}`)).toBeVisible();
        for (const permission of permissions) {
          await expect(appRow.getByText(permission, { exact: true })).toBeVisible();
        }
        const fieldDisconnect = card.getByRole("button", { name: `Disconnect ${fieldApp}` });
        await expect(fieldDisconnect).toBeVisible();

        await disconnect.click();
        const dialog = page.getByRole("alertdialog", { name: "Disconnect app?" });
        await expect(dialog.getByText(appName, { exact: false })).toBeVisible();
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await expect(disconnect).toBeVisible();

        await disconnect.click();
        await dialog.getByRole("button", { name: "Disconnect" }).click();
        await expect(dialog).toHaveCount(0);
        await expect(disconnect).toHaveCount(0);
        await expect(fieldDisconnect).toBeVisible();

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

        await page.goto(authorization(clientId, redirectUri, fullScope).url);
        await expect(page).toHaveURL(new RegExp(`/${locale}/oauth/consent\\?`));
        await expect(page.getByRole("heading", { name: `Connect ${appName}` })).toBeVisible();
      },
      { name: fieldApp, resourceUrl: fieldResource },
    );
  });
});
