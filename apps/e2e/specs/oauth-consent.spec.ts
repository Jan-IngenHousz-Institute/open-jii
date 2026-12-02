import { createHash, randomBytes, randomUUID } from "node:crypto";
import postgres from "postgres";

import { expect, test } from "../fixtures.ts";
import {
  assertSafeFixtureDatabase,
  databaseUrl,
  dismissCookieBanner,
  locale,
  seedEmail,
} from "../helpers.ts";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";
const issuer = `${api}/api/v1/auth`;
const resource = `${api}/mcp`;
const appName = "Research Notebook";

function authorization(clientId: string, redirectUri: string, scope: string) {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomUUID();
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    resource,
    scope,
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return { url: `${issuer}/oauth2/authorize?${query}`, verifier, state };
}

test("approves or declines a named app and remembers approval", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("Missing browser base URL");
  assertSafeFixtureDatabase();
  const redirectUri = new URL(`/${locale}/login`, baseURL).href;
  const clientId = randomUUID();
  const sql = postgres(databaseUrl, { connect_timeout: 2, max: 1 });
  await page.route(`${redirectUri}**`, (route) => route.fulfill({ body: "App callback" }));

  let resourceId: string | undefined;
  try {
    await sql`insert into oauth_clients
      (client_id, name, redirect_uris, scopes, token_endpoint_auth_method, grant_types, require_pkce)
      values (${clientId}, ${appName}, array[${redirectUri}], array['openid', 'offline_access', 'openjii:read', 'openjii:write'], 'none', array['authorization_code', 'refresh_token'], true)`;
    const insertedResources = await sql<
      { id: string }[]
    >`insert into oauth_resources (identifier, name, allowed_scopes)
      values (${resource}, 'openJII', array['openjii:read', 'openjii:write'])
      on conflict (identifier) do nothing returning id`;
    resourceId = insertedResources.at(0)?.id;
    await sql`insert into oauth_client_resources (client_id, resource_id)
      values (${clientId}, ${resource})`;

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
  } finally {
    try {
      await sql`delete from oauth_clients where client_id = ${clientId}`;
      if (resourceId) await sql`delete from oauth_resources where id = ${resourceId}`;
    } finally {
      await sql.end({ timeout: 1 });
    }
  }
});
