import { expect, test } from "../fixtures.ts";
import { dismissCookieBanner, locale, seedEmail } from "../helpers.ts";
import { appName, authorization, issuer, resource, withOAuthApp } from "../oauth-fixtures.ts";

test("approves or declines a named app and remembers approval", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("Missing browser base URL");
  const redirectUri = new URL(`/${locale}/login`, baseURL).href;
  await page.route(`${redirectUri}**`, (route) => route.fulfill({ body: "App callback" }));

  await withOAuthApp(redirectUri, async (clientId) => {
    const read = "openid offline_access openjii:read";
    const readWrite = `${read} openjii:write`;
    const first = authorization(clientId, redirectUri, read);
    await page.goto(first.url);
    await dismissCookieBanner(page);
    await expect(page).toHaveURL(new RegExp(`/${locale}/oauth/consent\\?`));
    await expect(page.getByRole("heading", { name: `Connect ${appName}` })).toBeVisible();
    await expect(page.getByText(seedEmail, { exact: false })).toBeVisible();
    await expect(page.getByText("Can read what you can open in openJII")).toBeVisible();
    await expect(page.getByText("Can make changes you approve")).toHaveCount(0);
    await page.getByRole("button", { name: "Approve" }).click();
    await page.waitForURL(`${redirectUri}?**`);

    const approved = new URL(page.url()).searchParams;
    expect(approved.get("state")).toBe(first.state);
    expect(approved.get("code")).toBeTruthy();
    const token = await fetch(`${issuer}/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: redirectUri,
        resource,
        code: approved.get("code") ?? "",
        code_verifier: first.verifier,
      }),
    });
    expect(token.status, token.ok ? undefined : await token.clone().text()).toBe(200);
    expect(await token.json()).toMatchObject({
      access_token: expect.any(String),
      refresh_token: expect.any(String),
    });

    const again = authorization(clientId, redirectUri, read);
    await page.goto(again.url);
    await page.waitForURL(`${redirectUri}?**`);
    const repeated = new URL(page.url()).searchParams;
    expect(repeated.get("state")).toBe(again.state);
    expect(repeated.get("code")).toBeTruthy();

    const decline = authorization(clientId, redirectUri, readWrite);
    await page.goto(decline.url);
    await expect(page.getByText("Can make changes you approve")).toBeVisible();
    await page.getByRole("button", { name: "Decline" }).click();
    await page.waitForURL(`${redirectUri}?**`);
    const declined = new URL(page.url()).searchParams;
    expect(declined.get("state")).toBe(decline.state);
    expect(declined.get("error")).toBe("access_denied");
    expect(declined.has("code")).toBe(false);

    await page.goto(`/${locale}/oauth/consent`);
    await expect(page.getByRole("heading", { name: "Could not connect the app" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  });
});
