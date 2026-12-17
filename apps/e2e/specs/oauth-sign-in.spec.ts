import { readLatestSignInOtp } from "@repo/devkit/otp";

import { expect, test } from "../fixtures.ts";
import {
  authSecret,
  databaseUrl,
  dismissCookieBanner,
  locale,
  seedEmail,
  waitForFreshOtp,
} from "../helpers.ts";
import { appName, authorization, withOAuthApp } from "../oauth-fixtures.ts";

test.use({ storageState: { cookies: [], origins: [] } });

test("returns a signed-out researcher to the same app request after email sign-in", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing browser base URL");
  const redirectUri = new URL(`/${locale}/login`, baseURL).href;

  await withOAuthApp(redirectUri, async (clientId) => {
    const request = authorization(clientId, redirectUri, "openid offline_access openjii:read");
    await page.goto(request.url, { waitUntil: "networkidle" });
    await expect(page).toHaveURL(new RegExp(`/${locale}/login\\?`));
    await dismissCookieBanner(page);

    const email = page.getByPlaceholder("Enter your email...");
    await email.fill(seedEmail);
    await expect(email).toHaveValue(seedEmail);
    const previousOtp = await readLatestSignInOtp(databaseUrl, seedEmail, authSecret).catch(
      () => null,
    );
    await page.getByRole("button", { name: "Continue with Email" }).click();
    const otp = await waitForFreshOtp(databaseUrl, seedEmail, previousOtp);
    await page.locator('input[autocomplete="one-time-code"]').fill(otp);

    await expect(page).toHaveURL(new RegExp(`/${locale}/oauth/consent\\?`), { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: `Connect ${appName}` })).toBeVisible();
    await expect(
      page.getByText(`If you approve, ${appName} can read what you can open in openJII`),
    ).toBeVisible();
    const consent = new URL(page.url()).searchParams;
    expect(consent.get("client_id")).toBe(clientId);
    expect(consent.get("state")).toBe(request.state);
  });
});

test("keeps a German sign-in on the German app consent page", async ({ page, baseURL }) => {
  test.skip(
    process.env.E2E_MULTI_LANGUAGE !== "1",
    "Requires the web server's multi-language flag",
  );
  if (!baseURL) throw new Error("Missing browser base URL");
  const callback = new URL("/oauth-localized-app-callback", baseURL).href;
  await page.route(`${callback}**`, (route) => route.fulfill({ body: "App callback" }));

  await withOAuthApp(callback, async (clientId) => {
    const request = authorization(clientId, callback, "openid offline_access openjii:read");
    const start = await page.request.get(request.url, { maxRedirects: 0 });
    expect(start.status()).toBe(302);
    const login = new URL(start.headers().location);
    expect(login.pathname).toBe("/login");
    login.pathname = "/de-DE/login";
    await page.goto(login.href, { waitUntil: "networkidle" });
    await expect(page).toHaveURL(login.href);
    await expect(page.getByRole("button", { name: "Switch language" })).toHaveCount(0);

    await page.getByPlaceholder("Geben Sie Ihre E-Mail ein...").fill(seedEmail);
    const previousOtp = await readLatestSignInOtp(databaseUrl, seedEmail, authSecret).catch(
      () => null,
    );
    await page.getByRole("button", { name: "Mit E-Mail fortfahren" }).click();
    const otp = await waitForFreshOtp(databaseUrl, seedEmail, previousOtp);
    let reply: unknown;
    await page.route("**/api/v1/auth/sign-in/email-otp", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      if (response.ok()) reply = await response.json();
      await route.fulfill({ response });
    });
    await page.locator('input[autocomplete="one-time-code"]').fill(otp);

    await expect(page).toHaveURL(/\/de-DE\/oauth\/consent\?/);
    if (!reply || typeof reply !== "object" || !("url" in reply) || typeof reply.url !== "string") {
      throw new Error("Email sign-in is missing the consent destination");
    }
    const returned = new URL(reply.url);
    expect(returned.origin).toBe(login.origin);
    expect(returned.pathname).toBe("/oauth/consent");
    expect(returned.searchParams.get("client_id")).toBe(clientId);
    expect(returned.searchParams.get("state")).toBe(request.state);
    returned.pathname = "/de-DE/oauth/consent";
    await expect(page).toHaveURL(returned.href);
    await expect(page.getByRole("heading", { name: `${appName} verbinden` })).toBeVisible();
    const consent = page.getByRole("main");
    const permissions = consent.getByRole("listitem");
    await expect(permissions).toHaveCount(2);
    await expect(permissions.first()).toContainText(
      `Wenn Sie zustimmen, kann ${appName} alles lesen, was Sie in openJII öffnen können, einschließlich privater Experimente, Messdaten`,
    );
    await expect(permissions.last()).toHaveText("Bleibt auch nach Ihrer Abmeldung verbunden");
    await expect(consent.getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Switch language" })).toHaveCount(0);

    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Genehmigen" }).click();
    await page.waitForURL(`${callback}?**`);
    const app = new URL(page.url()).searchParams;
    expect(app.get("state")).toBe(request.state);
    expect(app.get("code")).toBeTruthy();
  });
});
