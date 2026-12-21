import postgres from "postgres";

import { expect, test } from "../fixtures.ts";
import {
  assertSafeFixtureDatabase,
  databaseUrl,
  dismissCookieBanner,
  locale,
  seedEmail,
} from "../helpers.ts";
import { appName, authorization, issuer, resource, withOAuthApp } from "../oauth-fixtures.ts";

test("approves or declines a named app and remembers approval", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("Missing browser base URL");
  const redirectUri = new URL(`/${locale}/login`, baseURL).href;
  await page.route(`${redirectUri}**`, (route) => route.fulfill({ body: "App callback" }));

  await withOAuthApp(redirectUri, async (clientId) => {
    const read = "openid offline_access openjii:read";
    const withProfile = `${read} profile`;
    const first = authorization(clientId, redirectUri, read);
    await page.goto(first.url);
    await dismissCookieBanner(page);
    await expect(page).toHaveURL(new RegExp(`/${locale}/oauth/consent\\?`));
    await expect(page.getByRole("heading", { name: `Connect ${appName}` })).toBeVisible();
    await expect(page.getByText(seedEmail, { exact: false })).toBeVisible();
    await expect(
      page.getByText(
        `If you approve, ${appName} can read what you can open in openJII, including private experiments, measurements and visible contributor details.`,
      ),
    ).toBeVisible();
    await expect(page.getByText("Unverified app")).toBeVisible();
    await expect(page.getByText(`Returns to ${new URL(redirectUri).host}`)).toBeVisible();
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

    const decline = authorization(clientId, redirectUri, withProfile);
    await page.goto(decline.url);
    await expect(
      page.getByText("Can see your name and, if you have one, your profile picture"),
    ).toBeVisible();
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

test("the permission lines match the profile and connection granted to the app", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing browser base URL");
  assertSafeFixtureDatabase();
  const redirectUri = new URL("/oauth-fixture-callback", baseURL).href;
  const picture = new URL("/favicon.ico", baseURL).href;
  await page.route(`${redirectUri}**`, (route) => route.fulfill({ body: "App callback" }));

  const sql = postgres(databaseUrl, { connect_timeout: 2, max: 1 });
  try {
    const users = await sql<{ id: string; name: string; image: string | null }[]>`
      select id, name, image from users where email = ${seedEmail}
    `;
    const user = users.at(0);
    if (!user) throw new Error("Missing seeded researcher");
    await sql`update users set name = 'Seed User', image = ${picture} where id = ${user.id}`;

    try {
      await withOAuthApp(redirectUri, async (clientId) => {
        const request = authorization(clientId, redirectUri, "openid email");
        const response = await page.request.get(request.url, { maxRedirects: 0 });
        expect(response.status()).toBe(302);
        const returned = new URL(response.headers().location);
        expect(returned.origin + returned.pathname).toBe(redirectUri);
        expect(returned.searchParams.get("error")).toBe("invalid_scope");
        expect(returned.searchParams.has("code")).toBe(false);
      });

      const cases = [
        { scope: "openid", lines: [], profile: {}, refresh: false },
        {
          scope: "openid profile",
          lines: ["Can see your name and, if you have one, your profile picture"],
          profile: { name: "Seed User", given_name: "Seed", family_name: "User", picture },
          refresh: false,
        },
        {
          scope: "openid profile",
          lines: ["Can see your name and, if you have one, your profile picture"],
          profile: { name: "Seed User", given_name: "Seed", family_name: "User" },
          refresh: false,
          withoutPicture: true,
        },
        {
          scope: "openid offline_access",
          lines: ["Stays connected after you sign out"],
          profile: {},
          refresh: true,
        },
      ];

      for (const { scope, lines, profile, refresh, withoutPicture } of cases) {
        await test.step(withoutPicture ? `${scope} without a picture` : scope, async () => {
          if (withoutPicture) await sql`update users set image = null where id = ${user.id}`;
          await withOAuthApp(redirectUri, async (clientId) => {
            const request = authorization(clientId, redirectUri, scope);
            await page.goto(request.url);
            await expect(page.getByRole("heading", { name: `Connect ${appName}` })).toBeVisible();
            await expect(page.getByRole("main").getByRole("listitem")).toHaveText(lines);
            await page.getByRole("button", { name: "Approve" }).click();
            await page.waitForURL(`${redirectUri}?**`);

            const returned = new URL(page.url()).searchParams;
            expect(returned.get("state")).toBe(request.state);
            const code = returned.get("code");
            if (!code) throw new Error("App callback is missing a code");
            const token = await fetch(`${issuer}/oauth2/token`, {
              method: "POST",
              body: new URLSearchParams({
                grant_type: "authorization_code",
                client_id: clientId,
                redirect_uri: redirectUri,
                resource,
                code,
                code_verifier: request.verifier,
              }),
            });
            expect(token.status).toBe(200);
            const tokens: unknown = await token.json();
            if (
              !tokens ||
              typeof tokens !== "object" ||
              !("access_token" in tokens) ||
              typeof tokens.access_token !== "string"
            ) {
              throw new Error("Token exchange is missing an access token");
            }
            const info = await fetch(`${issuer}/oauth2/userinfo`, {
              headers: { authorization: `Bearer ${tokens.access_token}` },
            });
            expect(info.status).toBe(200);
            expect(await info.json()).toStrictEqual({ sub: user.id, ...profile });

            if (!refresh) {
              expect(tokens).not.toHaveProperty("refresh_token");
              return;
            }
            if (!("refresh_token" in tokens) || typeof tokens.refresh_token !== "string") {
              throw new Error("Token exchange is missing a refresh token");
            }
            const signOut = await page.request.post(`${issuer}/sign-out`, {
              headers: { origin: baseURL },
            });
            expect(signOut.status()).toBe(200);
            const session = await page.request.get(`${issuer}/get-session`);
            expect(session.status()).toBe(200);
            expect(await session.json()).toBeNull();

            const renewed = await fetch(`${issuer}/oauth2/token`, {
              method: "POST",
              body: new URLSearchParams({
                grant_type: "refresh_token",
                client_id: clientId,
                refresh_token: tokens.refresh_token,
                resource,
              }),
            });
            expect(renewed.status).toBe(200);
            expect(await renewed.json()).toMatchObject({
              access_token: expect.any(String),
              refresh_token: expect.any(String),
            });
          });
        });
      }
    } finally {
      await sql`update users set name = ${user.name}, image = ${user.image} where id = ${user.id}`;
    }
  } finally {
    await sql.end({ timeout: 1 });
  }
});
