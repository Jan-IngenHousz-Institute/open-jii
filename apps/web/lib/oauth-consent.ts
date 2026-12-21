import { z } from "zod";
import { env } from "~/env";
import type { SearchParamType } from "~/util/searchParams";

import { mcpIssuer, validApiScopes } from "@repo/auth/mcp";
import { API_POLICY, API_READ, API_WRITE, MCP_SCOPES } from "@repo/mcp/tool-registry";

export async function offersOAuthWrites() {
  try {
    const response = await fetch(`${mcpIssuer}/.well-known/oauth-authorization-server`, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const metadata: unknown = await response.json();
    const { scopes_supported: supported } = z
      .object({ scopes_supported: z.array(z.string()) })
      .parse(metadata);
    return [MCP_SCOPES.read, API_READ, MCP_SCOPES.write, API_WRITE].every((scope) =>
      supported.includes(scope),
    );
  } catch {
    return false;
  }
}

export const providerUrl = `${mcpIssuer}/oauth2`;

export async function previousWriteGrant(clientId: string, cookie: string, userId: string) {
  try {
    const response = await fetch(
      `${providerUrl}/get-consents?${new URLSearchParams({ clientId })}`,
      {
        headers: { cookie },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.status === 401 || response.status === 403 || response.status === 404)
      return { error: "appUnavailable" } as const;
    if (!response.ok) return null;
    const grants = z
      .array(
        z.object({
          clientId: z.string(),
          userId: z.literal(userId),
          hasWriteGrant: z.boolean().optional(),
          scopes: z.array(z.string()).optional(),
          writePolicyVersion: z.number().nullable().optional(),
        }),
      )
      .parse(await response.json())
      .filter((row) => row.clientId === clientId);
    // Before optional writes, get-consents returned an unfiltered page with scopes only.
    const grant = grants.at(0);
    if (
      grants.length > 1 ||
      (grant &&
        grant.hasWriteGrant === undefined &&
        (!grant.scopes || grant.scopes.includes(MCP_SCOPES.write)))
    )
      return { error: "appUnavailable" } as const;
    return {
      hadWriteGrant: grant?.hasWriteGrant ?? false,
      hadApiRead: grant?.scopes?.includes(API_READ) ?? false,
      offersApi: response.headers.get("x-openjii-write-policy") === String(API_POLICY),
    };
  } catch {
    return null;
  }
}

const permissions = new Map([
  [MCP_SCOPES.read, "auth.consent.read"],
  [MCP_SCOPES.write, null],
  [API_READ, "auth.consent.apiRead"],
  [API_WRITE, "auth.consent.apiWrite"],
  ["profile", "auth.consent.profile"],
  ["offline_access", "auth.consent.offlineAccess"],
  ["openid", null],
]);

export function getOAuthPermissionKeys(scopes: Iterable<string>) {
  const granted = new Set(scopes);
  return [...permissions].flatMap(([scope, key]) =>
    key !== null && granted.has(scope) ? [key] : [],
  );
}

const approvalParameters = ["code", "state", "iss"];
const declineParameters = ["error", "error_description", "error_uri", "state", "iss"];
const responseParameters = new Set([...approvalParameters, ...declineParameters]);

export function getOAuthAppRedirectUri(value: string | null) {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  return [...url.searchParams.keys()].some((key) => responseParameters.has(key)) ? null : url;
}

export function matchesOAuthAppRedirect(
  destination: URL,
  expected: URL,
  state: string | null,
  accept: boolean,
) {
  const returned = destination.searchParams;
  if (returned.get("state") !== (state === "" ? null : state)) return false;

  const fixed = new URLSearchParams(returned);
  for (const name of accept ? approvalParameters : declineParameters) {
    if (fixed.getAll(name).length > 1) return false;
    fixed.delete(name);
  }

  const original = expected.searchParams;
  if (fixed.size !== original.size) return false;
  for (const name of new Set(original.keys())) {
    const wanted = original.getAll(name).sort();
    const actual = fixed.getAll(name).sort();
    if (wanted.length !== actual.length || wanted.some((value, i) => value !== actual[i])) {
      return false;
    }
  }

  const address = new URL(destination);
  address.search = expected.search;
  return address.href === expected.href;
}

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
  const redirect = getOAuthAppRedirectUri(query.get("redirect_uri"));
  const expiry = Number(query.get("exp"));
  if (!clientId || !query.get("sig") || !redirect) {
    return null;
  }
  if (query.get("response_type") !== "code" || !Number.isSafeInteger(expiry) || expiry <= 0) {
    return null;
  }

  const scopes = new Set(query.get("scope")?.split(" ").filter(Boolean));
  if (!validApiScopes([...scopes])) return null;
  if ([...scopes].some((scope) => !permissions.has(scope))) return null;

  const clientUrl = URL.canParse(clientId) ? new URL(clientId) : null;
  return {
    clientId,
    clientHost: clientUrl?.host,
    redirectHost: redirect.host || redirect.protocol,
    localRedirect:
      redirect.hostname === "localhost" ||
      redirect.hostname === "[::1]" ||
      /^127(?:\.\d{1,3}){3}$/.test(redirect.hostname),
    expiresAt: expiry * 1_000,
    query: query.toString(),
    permissionKeys: getOAuthPermissionKeys(scopes),
  };
}

export async function getVerifiedOAuthApp(
  clientId: string,
  query: string,
  cookie: string,
): Promise<{ name: string } | { error: "invalidRequest" | "appUnavailable" }> {
  try {
    const response = await fetch(`${providerUrl}/public-client-prelogin`, {
      method: "POST",
      headers: {
        cookie,
        origin: new URL(env.NEXT_PUBLIC_BASE_URL).origin,
        "content-type": "application/json",
      },
      body: JSON.stringify({ client_id: clientId, oauth_query: query }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 400 || response.status === 401) return { error: "invalidRequest" };
    if (!response.ok) return { error: "appUnavailable" };
    const data: unknown = await response.json();
    if (
      !data ||
      typeof data !== "object" ||
      !("client_name" in data) ||
      typeof data.client_name !== "string"
    ) {
      return { error: "appUnavailable" };
    }
    const name = data.client_name.replace(/\p{Bidi_Control}/gu, "").trim();
    return name ? { name } : { error: "appUnavailable" };
  } catch {
    return { error: "appUnavailable" };
  }
}
