const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";

export const MCP_SCOPES = {
  read: "openjii:read",
  write: "openjii:write",
} as const;

export const mcpResource = `${apiUrl}/mcp`;

export const mcpIssuer = `${apiUrl}/api/v1/auth`;

export const mcpScopesSupported = [MCP_SCOPES.read, MCP_SCOPES.write];

export const oauthScopes = ["openid", "profile", "offline_access", ...mcpScopesSupported];

export const defaultOAuthScopes = ["openid", "offline_access", MCP_SCOPES.read];
