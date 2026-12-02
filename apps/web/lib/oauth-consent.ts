import { env } from "~/env";
import type { SearchParamType } from "~/util/searchParams";

import { MCP_SCOPES } from "@repo/auth/mcp";

export const providerUrl = `${env.NEXT_PUBLIC_API_URL}/api/v1/auth/oauth2`;

const permissions = new Map([
  [MCP_SCOPES.read, "auth.consent.read"],
  [MCP_SCOPES.write, "auth.consent.write"],
  ["openid", null],
  ["profile", null],
  ["offline_access", null],
]);

export function getOAuthConsentRequest(searchParams: Record<string, SearchParamType>) {
  const signedNames = new Set([searchParams.ba_param].flat());
  if (!signedNames.has("ba_param")) return null;

  const query = new URLSearchParams();
  for (const [name, values] of Object.entries(searchParams)) {
    if (name !== "sig" && !signedNames.has(name)) continue;
    for (const value of [values].flat()) {
      if (value !== undefined) query.append(name, value);
    }
  }

  const required = ["client_id", "scope", "redirect_uri", "response_type", "exp", "sig"];
  if (required.some((name) => query.getAll(name).length !== 1)) return null;
  if (query.has("claims")) return null;

  const clientId = query.get("client_id");
  const expiry = Number(query.get("exp"));
  if (!clientId || !query.get("sig") || !query.get("redirect_uri")) return null;
  if (query.get("response_type") !== "code" || !Number.isSafeInteger(expiry) || expiry <= 0) {
    return null;
  }

  const scopes = new Set(query.get("scope")?.split(" ").filter(Boolean));
  if ([...scopes].some((scope) => !permissions.has(scope))) return null;

  return {
    clientId,
    expiresAt: expiry * 1_000,
    query: query.toString(),
    permissionKeys: [...permissions].flatMap(([scope, key]) =>
      key !== null && scopes.has(scope) ? [key] : [],
    ),
  };
}

export async function getOAuthAppName(clientId: string, cookie: string) {
  const query = new URLSearchParams({ client_id: clientId });
  try {
    const response = await fetch(`${providerUrl}/public-client?${query}`, {
      headers: { cookie },
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || !("client_name" in data)) return null;
    return typeof data.client_name === "string" && data.client_name.trim()
      ? data.client_name
      : null;
  } catch {
    return null;
  }
}
