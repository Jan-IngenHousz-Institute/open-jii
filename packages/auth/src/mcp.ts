import { sharedAuthOptions } from "./options.ts";

// Both trimmed the way Better Auth trims its baseURL, so the issuer matches the one it signs with.
const apiOrigin = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020").replace(/\/+$/, "");
const webOrigin = (process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");

export const MCP_SCOPES = {
  read: "openjii:read",
  write: "openjii:write",
} as const;

export const mcpResource = `${apiOrigin}/mcp`;

export const mcpIssuer = `${apiOrigin}${sharedAuthOptions.basePath}`;

export const oauthLoginPage = `${webOrigin}/login`;

export const oauthConsentPage = `${webOrigin}/oauth/consent`;

export const mcpScopesSupported = [MCP_SCOPES.read, MCP_SCOPES.write];

export const oauthScopes = ["openid", "profile", "offline_access", ...mcpScopesSupported];

export const defaultOAuthScopes = ["openid", "offline_access", MCP_SCOPES.read];
