import type { Page } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";

import { readLatestSignInOtp } from "@repo/devkit/otp";

import { expect, test as setup } from "../fixtures.ts";
import {
  authSecret,
  databaseUrl,
  dismissCookieBanner,
  locale,
  newcomerEmail,
  seedEmail,
  waitForFreshOtp,
} from "../helpers.ts";
import { appName, authorization, withOAuthApp } from "../oauth-fixtures.ts";

const authFile = path.join(import.meta.dirname, "..", ".auth", "seed.json");
const newcomerAuthFile = path.join(import.meta.dirname, "..", ".auth", "newcomer.json");

async function signInWithEmailCode(page: Page, email: string) {
  await dismissCookieBanner(page);

  const emailInput = page.getByPlaceholder("Enter your email...");
  await emailInput.fill(email);
  await expect(emailInput).toHaveValue(email);

  const previousOtp = await readLatestSignInOtp(databaseUrl, email, authSecret).catch(() => null);
  await page.getByRole("button", { name: "Continue with Email" }).click();
  const otp = await waitForFreshOtp(databaseUrl, email, previousOtp);

  const codeInput = page.locator('input[autocomplete="one-time-code"]');
  await expect(codeInput).toBeVisible({ timeout: 10_000 });
  await codeInput.fill(otp);
}

async function saveSession(page: Page, outputFile: string) {
  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  await page.waitForURL(`**/${locale}/platform`, { timeout: 15_000 });

  const passkeyDismiss = page.getByRole("button", { name: "Not now" });
  const passkeyPromptAppeared = await passkeyDismiss
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (passkeyPromptAppeared) await passkeyDismiss.click();

  await page.context().storageState({ path: outputFile });
}

setup(
  "returns a signed-out researcher to the same app request and saves the seed session",
  async ({ page, baseURL }) => {
    if (!baseURL) throw new Error("Missing browser base URL");
    const callback = new URL(`/${locale}/login`, baseURL).href;
    await withOAuthApp(callback, async (clientId) => {
      const request = authorization(clientId, callback, "openid offline_access openjii:read");
      await page.goto(request.url, { waitUntil: "networkidle" });
      await expect(page).toHaveURL(new RegExp(`/${locale}/login\\?`));
      await signInWithEmailCode(page, seedEmail);
      await expect(page).toHaveURL(new RegExp(`/${locale}/oauth/consent\\?`));
      await expect(page.getByRole("heading", { name: `Connect ${appName}` })).toBeVisible();
      const query = new URL(page.url()).searchParams;
      expect(query.get("state")).toBe(request.state);
      expect(query.get("client_id")).toBe(clientId);
    });
    await page.goto(`/${locale}/platform`);
    await saveSession(page, authFile);
  },
);

setup("authenticate as the newcomer", async ({ page }) => {
  await page.goto(`/${locale}/login`, { waitUntil: "networkidle" });
  await signInWithEmailCode(page, newcomerEmail);
  await saveSession(page, newcomerAuthFile);
});
