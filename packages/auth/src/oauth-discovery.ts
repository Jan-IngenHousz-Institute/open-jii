import type { BetterAuthPlugin } from "better-auth";

import { sharedAuthOptions } from "./options.ts";

const keyBoundTokenField = "dpop_signing_alg_values_supported";

const providerDiscoveryPaths = new Set([
  `${sharedAuthOptions.basePath}/.well-known/oauth-authorization-server`,
  `${sharedAuthOptions.basePath}/.well-known/openid-configuration`,
]);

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

// Keeps the provider's own discovery documents from offering tokens bound to a client's key.
export function oauthDiscoveryDocuments() {
  return {
    id: "openjii-oauth-discovery",
    onRequest: async (request, ctx) => {
      if (!providerDiscoveryPaths.has(new URL(request.url).pathname)) return;
      const handled = await ctx.getPlugin("oauth-provider")?.onRequest(request, ctx);
      if (!handled || !("response" in handled)) {
        throw new Error(`The OAuth provider no longer answers ${new URL(request.url).pathname}`);
      }
      return { response: await withoutKeyBoundTokens(handled.response) };
    },
  } satisfies BetterAuthPlugin;
}
