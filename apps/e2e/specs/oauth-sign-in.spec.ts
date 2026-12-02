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
    const consent = new URL(page.url()).searchParams;
    expect(consent.get("client_id")).toBe(clientId);
    expect(consent.get("state")).toBe(request.state);
  });
});
