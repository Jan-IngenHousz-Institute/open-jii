import { API_POLICY, API_READ, API_WRITE, MCP_SCOPES } from "@repo/mcp/tool-registry";

import { sharedAuthOptions } from "./options.ts";

export { MCP_SCOPES } from "@repo/mcp/tool-registry";

export function validApiScopes(scopes: readonly string[]) {
  const write = scopes.includes(MCP_SCOPES.write);
  return (
    write === scopes.includes(API_WRITE) &&
    (!write || scopes.includes(API_READ)) &&
    (!scopes.includes(API_READ) || scopes.includes(MCP_SCOPES.read))
  );
}

export function withoutWrites(scopes: readonly string[]) {
  return scopes.filter((scope) => scope !== MCP_SCOPES.write && scope !== API_WRITE);
}

// Trimmed the way Better Auth trims its baseURL, so the issuer matches the one it signs with.
function withoutTrailingSlashes(url: string) {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}

export function oauthAddresses(apiUrl = "http://localhost:3020", webUrl = "http://localhost:3000") {
  const apiOrigin = withoutTrailingSlashes(apiUrl);
  const webOrigin = withoutTrailingSlashes(webUrl);
  return {
    issuer: `${apiOrigin}${sharedAuthOptions.basePath}`,
    resource: `${apiOrigin}/mcp`,
    localApp: `${apiOrigin}/.well-known/oauth-local-app.json`,
    loginPage: `${webOrigin}/login`,
    consentPage: `${webOrigin}/oauth/consent`,
  };
}

const addresses = oauthAddresses(process.env.NEXT_PUBLIC_API_URL, process.env.NEXT_PUBLIC_BASE_URL);

export const mcpResource = addresses.resource;

export const mcpIssuer = addresses.issuer;

// Metadata for apps on the user's computer that support a metadata URL but publish none.
// The provider ignores the port of a local callback, so an app only has to match a path.
export const localAppMetadata = {
  client_id: addresses.localApp,
  client_name: "AI app on your computer",
  application_type: "native",
  token_endpoint_auth_method: "none",
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  redirect_uris: ["http://127.0.0.1", "http://localhost"].flatMap((origin) =>
    ["/", "/callback", "/oauth/callback", "/mcp/oauth/callback"].map((path) => `${origin}${path}`),
  ),
};

export const oauthLoginPage = addresses.loginPage;

export const oauthConsentPage = addresses.consentPage;

export const agentWritesEnabled = process.env.AGENT_WRITES_ENABLED === "true";

export const mcpScopesSupported = agentWritesEnabled
  ? [MCP_SCOPES.read, API_READ, MCP_SCOPES.write, API_WRITE]
  : [MCP_SCOPES.read, API_READ];

export const oauthScopes = ["openid", "profile", "offline_access", ...mcpScopesSupported];

export const defaultOAuthScopes = ["openid", "offline_access", MCP_SCOPES.read];

export const mcpDispatchTimeoutMs = 10_000;

export const oauthConsentPageSize = 100;

export const oauthSupportedPrompts = ["login", "consent", "none"];

// The listing shows the approved permission even while the server has paused writes.
// A token can only narrow a current approval.
export function apiPermissions(
  consent: {
    disabled: boolean | null;
    scopes: readonly string[];
    resources: readonly string[] | null;
    writePolicyVersion: number | null;
  },
  token: readonly string[] = consent.scopes,
) {
  const read =
    !consent.disabled &&
    consent.writePolicyVersion === API_POLICY &&
    consent.resources?.includes(mcpResource) === true &&
    validApiScopes(consent.scopes) &&
    [MCP_SCOPES.read, API_READ].every(
      (scope) => consent.scopes.includes(scope) && token.includes(scope),
    );
  const hasWriteGrant =
    read &&
    [MCP_SCOPES.write, API_WRITE].every(
      (scope) => consent.scopes.includes(scope) && token.includes(scope),
    );
  return { read, hasWriteGrant, write: agentWritesEnabled && hasWriteGrant };
}
