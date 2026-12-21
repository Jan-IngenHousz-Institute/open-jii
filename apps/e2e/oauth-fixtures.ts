import { createHash, randomBytes, randomUUID } from "node:crypto";
import postgres from "postgres";

import { assertSafeFixtureDatabase, databaseUrl } from "./helpers.ts";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";
export const issuer = `${api}/api/v1/auth`;
export const resource = `${api}/mcp`;
export const appName = "Research Notebook";

export function authorization(
  clientId: string,
  redirectUri: string,
  scope: string,
  resourceUrl = resource,
) {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomUUID();
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    resource: resourceUrl,
    scope,
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return { url: `${issuer}/oauth2/authorize?${query}`, verifier, state };
}

export async function withOAuthApp(
  redirectUri: string,
  run: (clientId: string, approvalCreatedAt: () => Promise<Date>) => Promise<void>,
  { name = appName, resourceUrl = resource } = {},
) {
  assertSafeFixtureDatabase();
  const clientId = randomUUID();
  const sql = postgres(databaseUrl, { connect_timeout: 2, max: 1 });
  try {
    await sql`insert into oauth_clients
      (client_id, name, redirect_uris, scopes, token_endpoint_auth_method, grant_types, require_pkce)
      values (${clientId}, ${name}, array[${redirectUri}], array['openid', 'profile', 'offline_access', 'openjii:read', 'openjii:write','openjii:api:read','openjii:api:write'], 'none', array['authorization_code', 'refresh_token'], true)`;
    await sql`insert into oauth_resources (identifier, name, allowed_scopes)
      values (${resourceUrl}, 'openJII', array['openjii:read','openjii:write','openjii:api:read','openjii:api:write'])
      on conflict (identifier) do nothing`;
    await sql`insert into oauth_client_resources (client_id, resource_id)
      values (${clientId}, ${resourceUrl})`;

    await run(clientId, async () => {
      const approvals = await sql<{ created_at: Date }[]>`
        select created_at at time zone 'UTC' as created_at
        from oauth_consents where client_id = ${clientId}`;
      if (approvals.length !== 1) throw new Error("Expected one approval for the test app");
      return approvals[0].created_at;
    });
  } finally {
    try {
      await sql`delete from oauth_clients where client_id = ${clientId}`;
    } finally {
      await sql.end({ timeout: 1 });
    }
  }
}
