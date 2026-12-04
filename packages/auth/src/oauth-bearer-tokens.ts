import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { BetterAuthPlugin, DBAdapter } from "better-auth";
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

const authorizeRoute = "/oauth2/authorize";

const clientChoicePaths = new Set([authorizeRoute, "/oauth2/consent", "/oauth2/continue"]);

interface ClientChoiceRequest {
  path?: string;
  query?: unknown;
  body?: unknown;
}

interface StoredClientLookup {
  verifySignedQuery: (query: string) => Promise<boolean>;
  findClient: (clientId: string) => Promise<unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clientIdIn(parameters: unknown) {
  return isRecord(parameters) && typeof parameters.client_id === "string"
    ? [parameters.client_id]
    : [];
}

// An authorization request is read from both places: the provider takes a form on POST, but
// resumes a request after sign-in from the query of the sign-in POST.
export async function chosenClientIds(
  { path, query, body }: ClientChoiceRequest,
  verifySignedQuery: StoredClientLookup["verifySignedQuery"],
) {
  if (path === authorizeRoute) return [...new Set([...clientIdIn(query), ...clientIdIn(body)])];
  if (!path || !clientChoicePaths.has(path) || !isRecord(body)) return [];
  const signed = body.oauth_query;
  if (typeof signed !== "string" || !(await verifySignedQuery(signed))) return [];
  return clientIdIn(Object.fromEntries(new URLSearchParams(signed)));
}

export function requiresBoundTokens(client: unknown) {
  if (!isRecord(client)) return false;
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

export async function namesBoundTokenClient(
  request: ClientChoiceRequest,
  { verifySignedQuery, findClient }: StoredClientLookup,
) {
  const clientIds = await chosenClientIds(request, verifySignedQuery);
  const stored = await Promise.all(clientIds.map(findClient));
  return stored.some(requiresBoundTokens);
}

// Success leaves the provider as a signed page address or a code; an error it decided on itself
// is a status of 400 or more, or a redirect that carries `error` and neither of those.
export function isProviderError(answer: unknown) {
  if (!isRecord(answer)) return false;
  if (typeof answer.statusCode === "number" && answer.statusCode >= 400) return true;
  const target =
    answer.redirect === true
      ? answer.url
      : answer.headers instanceof Headers
        ? answer.headers.get("location")
        : undefined;
  if (typeof target !== "string" || !URL.canParse(target)) return false;
  const parameters = new URL(target).searchParams;
  return parameters.has("error") && !parameters.has("code") && !parameters.has("sig");
}

export function boundTokenRefusal() {
  return Response.json(
    {
      error: "invalid_client",
      error_description:
        "This server issues bearer tokens only, and the app's metadata requires bound tokens.",
    },
    { status: 400 },
  );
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

const storedClients = (ctx: {
  context: { secret: string; adapter: DBAdapter };
}): StoredClientLookup => ({
  verifySignedQuery: (query) => verifyOAuthQueryParams(query, ctx.context.secret),
  findClient: (value) =>
    ctx.context.adapter.findOne({ model: "oauthClient", where: [{ field: "clientId", value }] }),
});

// Keeps the server to bearer tokens: a token request's DPoP proof and an authorization request's
// dpop_jkt are dropped before the provider reads them, discovery offers no key-bound tokens, and an
// app whose stored record requires bound tokens is refused. Only stored records are read: the
// provider registers a first-contact app itself, so authorize checks again once it has.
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
          handler: createAuthMiddleware(async (ctx) =>
            (await namesBoundTokenClient(ctx, storedClients(ctx)))
              ? boundTokenRefusal()
              : undefined,
          ),
        },
      ],
      after: [
        {
          matcher: (ctx) => ctx.path === authorizeRoute,
          handler: createAuthMiddleware(async (ctx) => {
            if (isProviderError(ctx.context.returned)) return;
            if (!(await namesBoundTokenClient(ctx, storedClients(ctx)))) return;
            // The answer being replaced may be a redirect whose address carries a code.
            ctx.context.responseHeaders?.delete("location");
            return boundTokenRefusal();
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
