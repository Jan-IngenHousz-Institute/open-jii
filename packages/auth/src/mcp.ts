import { sharedAuthOptions } from "./options.ts";

export function oauthAddresses(apiUrl = "http://localhost:3020", webUrl = "http://localhost:3000") {
  // Both trimmed the way Better Auth trims its baseURL, so the issuer matches the one it signs with.
  const apiOrigin = apiUrl.replace(/\/+$/, "");
  const webOrigin = webUrl.replace(/\/+$/, "");
  return {
    issuer: `${apiOrigin}${sharedAuthOptions.basePath}`,
    resource: `${apiOrigin}/mcp`,
    loginPage: `${webOrigin}/login`,
    consentPage: `${webOrigin}/oauth/consent`,
  };
}

const addresses = oauthAddresses(process.env.NEXT_PUBLIC_API_URL, process.env.NEXT_PUBLIC_BASE_URL);

export const MCP_SCOPES = {
  read: "openjii:read",
  write: "openjii:write",
} as const;

export const mcpResource = addresses.resource;

export const mcpIssuer = addresses.issuer;

export const oauthLoginPage = addresses.loginPage;

export const oauthConsentPage = addresses.consentPage;

export const mcpScopesSupported = [MCP_SCOPES.read, MCP_SCOPES.write];

export const oauthScopes = ["openid", "profile", "offline_access", ...mcpScopesSupported];

export const defaultOAuthScopes = ["openid", "offline_access", MCP_SCOPES.read];
