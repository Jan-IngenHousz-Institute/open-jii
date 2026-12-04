import type { BetterAuthPlugin } from "better-auth";

import { sharedAuthOptions } from "./options.ts";

const keyBoundTokenField = "dpop_signing_alg_values_supported";

const tokenPath = `${sharedAuthOptions.basePath}/oauth2/token`;

const authorizePath = `${sharedAuthOptions.basePath}/oauth2/authorize`;

const keyThumbprintParameter = "dpop_jkt";

const providerDiscoveryPaths = new Set([
  `${sharedAuthOptions.basePath}/.well-known/oauth-authorization-server`,
  `${sharedAuthOptions.basePath}/.well-known/openid-configuration`,
]);

type ProviderAnswer = (
  request: Request,
) => Promise<{ response: Response } | { request: Request } | undefined | void>;

export async function withoutKeyBoundTokens(response: Response) {
  if (!response.headers.get("content-type")?.includes("application/json")) return response;
  let document: unknown;
  try {
    document = await response.clone().json();
  } catch {
    return response;
  }
  if (!document || typeof document !== "object" || Array.isArray(document)) return response;
  if (!(keyBoundTokenField in document)) return response;
  const offered = Object.fromEntries(
    Object.entries(document).filter(([field]) => field !== keyBoundTokenField),
  );
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify(offered), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function withoutKeyThumbprint(request: Request) {
  const url = new URL(request.url);
  const form =
    request.method === "POST" ? new URLSearchParams(await request.clone().text()) : undefined;
  const parameters = form ?? url.searchParams;
  if (!parameters.has(keyThumbprintParameter)) return undefined;
  parameters.delete(keyThumbprintParameter);
  const headers = new Headers([...request.headers].filter(([name]) => name !== "content-length"));
  return new Request(url, { method: request.method, headers, body: form?.toString() });
}

export async function bearerTokensOnly(
  request: Request,
  providerAnswer: ProviderAnswer,
): Promise<{ request: Request } | { response: Response } | undefined> {
  const path = new URL(request.url).pathname;
  if (path === tokenPath && request.headers.has("dpop")) {
    // Built afresh: a Request copied from the incoming one can carry its headers on to the endpoint.
    const headers = new Headers([...request.headers].filter(([name]) => name !== "dpop"));
    const body = request.body ? await request.arrayBuffer() : undefined;
    return { request: new Request(request.url, { method: request.method, headers, body }) };
  }
  if (path === authorizePath) {
    const plain = await withoutKeyThumbprint(request);
    return plain ? { request: plain } : undefined;
  }
  if (!providerDiscoveryPaths.has(path)) return undefined;
  const handled = await providerAnswer(request);
  if (!handled || !("response" in handled)) {
    throw new Error(`The OAuth provider no longer answers ${path}`);
  }
  return { response: await withoutKeyBoundTokens(handled.response) };
}

// Keeps the server to bearer tokens: a token request's DPoP proof and an authorization request's
// dpop_jkt are dropped before the provider reads them, and discovery offers no key-bound tokens.
export function oauthBearerTokens() {
  return {
    id: "openjii-oauth-bearer-tokens",
    onRequest: (request, ctx) =>
      bearerTokensOnly(request, async (forwarded) =>
        ctx.getPlugin("oauth-provider")?.onRequest(forwarded, ctx),
      ),
  } satisfies BetterAuthPlugin;
}
