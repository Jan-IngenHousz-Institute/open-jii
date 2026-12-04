import { getOAuthProviderApi } from "@better-auth/oauth-provider";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";

import { sharedAuthOptions } from "./options.ts";

const keyBoundTokenField = "dpop_signing_alg_values_supported";

const tokenPath = `${sharedAuthOptions.basePath}/oauth2/token`;

const authorizePath = `${sharedAuthOptions.basePath}/oauth2/authorize`;

const keyThumbprintParameter = "dpop_jkt";

const providerDiscoveryPaths = new Set([
  `${sharedAuthOptions.basePath}/.well-known/oauth-authorization-server`,
  `${sharedAuthOptions.basePath}/.well-known/openid-configuration`,
]);

const clientChoicePaths = new Set(["/oauth2/authorize", "/oauth2/consent", "/oauth2/continue"]);

const boundTokenRefusal =
  "This server issues bearer tokens only, and the app's metadata requires bound tokens.";

interface ClientChoiceRequest {
  path?: string;
  method?: string;
  query?: unknown;
  body?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function chosenClientId({ path, method, query, body }: ClientChoiceRequest) {
  if (path === "/oauth2/authorize") {
    const parameters = method === "POST" ? body : query;
    return isRecord(parameters) && typeof parameters.client_id === "string"
      ? parameters.client_id
      : undefined;
  }
  if (!path || !clientChoicePaths.has(path) || !isRecord(body)) return undefined;
  if (typeof body.oauth_query !== "string") return undefined;
  return new URLSearchParams(body.oauth_query).get("client_id") ?? undefined;
}

export function requiresBoundTokens(client: {
  dpopBoundAccessTokens?: unknown;
  metadata?: unknown;
}) {
  if (client.dpopBoundAccessTokens === true) return true;
  let metadata = client.metadata;
  if (typeof metadata === "string") {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      return false;
    }
  }
  return isRecord(metadata) && metadata.dpop_bound_access_tokens === true;
}

export function boundTokenRefusalUrl(errorPage: string) {
  const url = new URL(errorPage);
  url.searchParams.set("error", "invalid_client");
  url.searchParams.set("error_description", boundTokenRefusal);
  return url.toString();
}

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
// dpop_jkt are dropped before the provider reads them, discovery offers no key-bound tokens, and an
// app whose metadata requires bound tokens is refused before the researcher is asked to approve it.
export function oauthBearerTokens() {
  return {
    id: "openjii-oauth-bearer-tokens",
    onRequest: (request, ctx) =>
      bearerTokensOnly(request, async (forwarded) =>
        ctx.getPlugin("oauth-provider")?.onRequest(forwarded, ctx),
      ),
    hooks: {
      before: [
        {
          matcher: (ctx) => clientChoicePaths.has(ctx.path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            const clientId = chosenClientId(ctx);
            const provider = ctx.context.getPlugin("oauth-provider");
            if (!clientId || !provider) return;
            let client;
            try {
              client = await getOAuthProviderApi(ctx, provider.options).getClient(clientId);
            } catch {
              return;
            }
            if (!client || !requiresBoundTokens(client)) return;
            const url = boundTokenRefusalUrl(
              ctx.context.options.onAPIError?.errorURL ?? `${ctx.context.baseURL}/error`,
            );
            const fromFetch = ctx.request?.headers.get("sec-fetch-mode") === "cors";
            if (fromFetch || ctx.headers?.get("accept")?.includes("application/json")) {
              return ctx.json({ redirect: true, url });
            }
            throw ctx.redirect(url);
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
