import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { BetterAuthPlugin, DBAdapter } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";

import { oauthConsentPage, oauthLoginPage, oauthSupportedPrompts } from "./mcp.ts";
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

const signedChoicePaths = new Set(["/oauth2/consent", "/oauth2/continue"]);

const continuationPages = new Set(
  [oauthLoginPage, oauthConsentPage].map((page) => {
    const url = new URL(page);
    return `${url.origin}${url.pathname}`;
  }),
);

interface SignedChoiceRequest {
  path?: string;
  body?: unknown;
}

interface StoredClientLookup {
  verifySignedQuery: (query: string) => Promise<boolean>;
  findClient: (clientId: string) => Promise<unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function verifiedClientId(
  signed: unknown,
  verifySignedQuery: StoredClientLookup["verifySignedQuery"],
) {
  if (typeof signed !== "string" || !(await verifySignedQuery(signed))) return undefined;
  return new URLSearchParams(signed).get("client_id") ?? undefined;
}

// The query of the provider's redirect to its sign-in or consent page, the signed value those
// pages send back; any other answer has none.
export function continuationQuery(answer: unknown) {
  if (!isRecord(answer)) return undefined;
  const target =
    answer.redirect === true
      ? answer.url
      : answer.headers instanceof Headers
        ? answer.headers.get("location")
        : undefined;
  if (typeof target !== "string" || !URL.canParse(target)) return undefined;
  const url = new URL(target);
  return continuationPages.has(`${url.origin}${url.pathname}`) ? url.search.slice(1) : undefined;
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

async function signedForBoundTokenClient(signed: unknown, lookup: StoredClientLookup) {
  const clientId = await verifiedClientId(signed, lookup.verifySignedQuery);
  return clientId !== undefined && requiresBoundTokens(await lookup.findClient(clientId));
}

export function choiceRequiresBoundTokens(
  { path, body }: SignedChoiceRequest,
  lookup: StoredClientLookup,
) {
  if (!path || !signedChoicePaths.has(path) || !isRecord(body)) return Promise.resolve(false);
  return signedForBoundTokenClient(body.oauth_query, lookup);
}

export function continuationRequiresBoundTokens(answer: unknown, lookup: StoredClientLookup) {
  return signedForBoundTokenClient(continuationQuery(answer), lookup);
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

export async function openJiiOAuthDiscovery(response: Response) {
  if (!response.headers.get("content-type")?.includes("application/json")) return response;
  let document: unknown;
  try {
    document = await response.clone().json();
  } catch {
    return response;
  }
  if (!isRecord(document)) return response;
  const hasOpenIdOptions = "prompt_values_supported" in document;
  if (!(keyBoundTokenField in document) && !hasOpenIdOptions) return response;
  const offered = { ...document };
  delete offered[keyBoundTokenField];
  if (hasOpenIdOptions) {
    offered.claims_parameter_supported = false;
    offered.prompt_values_supported = oauthSupportedPrompts;
  }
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
  return { response: await openJiiOAuthDiscovery(handled.response) };
}

const storedClients = (ctx: {
  context: { secret: string; adapter: DBAdapter };
}): StoredClientLookup => ({
  verifySignedQuery: (query) => verifyOAuthQueryParams(query, ctx.context.secret),
  findClient: (value) =>
    ctx.context.adapter.findOne({ model: "oauthClient", where: [{ field: "clientId", value }] }),
});

// Bearer tokens only: proofs and dpop_jkt are dropped, discovery offers no bound tokens, and an app
// whose stored record requires them is refused at the provider's sign-in, consent or choice steps.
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
          matcher: (ctx) => signedChoicePaths.has(ctx.path ?? ""),
          handler: createAuthMiddleware(async (ctx) =>
            (await choiceRequiresBoundTokens(ctx, storedClients(ctx)))
              ? boundTokenRefusal()
              : undefined,
          ),
        },
      ],
      after: [
        {
          matcher: (ctx) => ctx.path === authorizeRoute,
          handler: createAuthMiddleware(async (ctx) => {
            const answer = ctx.context.returned;
            if (!(await continuationRequiresBoundTokens(answer, storedClients(ctx)))) return;
            ctx.context.responseHeaders?.delete("location");
            return boundTokenRefusal();
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
