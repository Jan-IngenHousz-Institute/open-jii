/**
 * What the authorization server and the MCP endpoint must agree on. Its own entry so the
 * backend can read it without loading the auth instance, which tests mock.
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";

export const MCP_SCOPES = {
  read: "openjii:read",
  write: "openjii:write",
} as const;

/** The MCP endpoint's canonical URI: the OAuth `resource` and every token's audience. */
export const mcpResource = `${apiUrl}/mcp`;

/** Better Auth's issuer is its base URL including the base path. */
export const mcpIssuer = `${apiUrl}/api/v1/auth`;

export const mcpScopesSupported = [MCP_SCOPES.read, MCP_SCOPES.write];
