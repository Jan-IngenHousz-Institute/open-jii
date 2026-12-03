import {
  auth,
  Client,
  discoverOAuthServerInfo,
  extractWWWAuthenticateParams,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import type {
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { z } from "zod";

import { zWhoAmIOutput } from "@repo/api/domains/user/user.tools.schema";
import { MCP_SCOPES, defaultOAuthScopes } from "@repo/auth/mcp";
import { assertLocalDatabase, readLatestSignInOtp } from "@repo/devkit/otp";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

const api = new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020");
const web = new URL(process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000");
const resource = new URL("/mcp", api);
const redirect = new URL("/mcp-check/callback", "http://127.0.0.1:8976");
const legacy = "2025-11-25";
const modern = "2026-07-28";
const userAgent = "openJII-MCP-check/1.0";
const whoAmI = TOOL_REGISTRY.who_am_i.name;
const toolCall = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: whoAmI } };
const authorization = (token: string) => `Bearer ${token}`;

const oauthResponse = z.object({ url: z.string().url() });
const jwtClaims = z.object({ aud: z.union([z.string(), z.array(z.string())]), scope: z.string() });

function check(label: string, passed: boolean, detail?: string): asserts passed {
  const line = `${label}${detail ? ` (${detail})` : ""}`;
  if (!passed) throw new Error(line);
  console.log(`PASS ${line}`);
}

function local(url: URL) {
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    throw new Error("The maintained sign-in check requires a local stack");
  }
}

function send(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, { signal: AbortSignal.timeout(30_000), ...init });
  request.headers.set("User-Agent", userAgent);
  return fetch(request);
}

function oauthPost(issuer: string, path: string, body: object, cookie?: string) {
  return send(`${issuer}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: web.origin,
      ...(cookie && { Cookie: cookie }),
    },
    body: JSON.stringify(body),
    redirect: "manual",
  });
}

class CheckClientCredentials implements OAuthClientProvider {
  private readonly clientId: string;
  private readonly authorizationState = randomUUID();
  private discovery?: OAuthDiscoveryState;
  private verifier = "";
  private savedTokens?: StoredOAuthTokens;
  readonly redirectUrl = redirect;
  authorizationUrl?: URL;
  readonly clientMetadata = {
    redirect_uris: [redirect.href],
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: "none",
  };

  constructor(clientId: string) {
    this.clientId = clientId;
  }

  clientInformation() {
    return { client_id: this.clientId };
  }

  state() {
    return this.authorizationState;
  }

  tokens() {
    return this.savedTokens;
  }

  saveTokens(tokens: StoredOAuthTokens) {
    this.savedTokens = tokens;
  }

  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }

  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }

  codeVerifier() {
    return this.verifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState) {
    this.discovery = state;
  }

  discoveryState() {
    return this.discovery;
  }
}

async function signInAndApprove(
  credentials: CheckClientCredentials,
  issuer: string,
  email: string,
  databaseUrl: string,
  authSecret: string,
  omitScope = false,
) {
  const authUrl = credentials.authorizationUrl;
  if (!authUrl) throw new Error("The SDK did not produce an authorization URL");
  if (omitScope) authUrl.searchParams.delete("scope");

  const authorize = await send(authUrl, { headers: { Accept: "text/html" }, redirect: "manual" });
  const loginLocation =
    authorize.headers.get("Location") ??
    (authorize.ok ? oauthResponse.parse(await authorize.json()).url : undefined);
  const login = loginLocation ? new URL(loginLocation) : undefined;
  check(
    `Authorize sends ${email} to sign-in`,
    login?.origin === web.origin && login.pathname === "/login",
    [authorize.status, login?.origin, login?.pathname, login?.searchParams.get("error")]
      .filter(Boolean)
      .join(" "),
  );
  check(`Web app serves the sign-in page for ${email}`, (await send(login)).ok);

  const sent = await oauthPost(issuer, "/email-otp/send-verification-otp", {
    email,
    type: "sign-in",
  });
  if (!sent.ok) throw new Error(`Send email code answered ${sent.status}`);
  const otp = await readLatestSignInOtp(databaseUrl, email, authSecret);
  const signedIn = await oauthPost(issuer, "/sign-in/email-otp", {
    email,
    otp,
    oauth_query: login.search.slice(1),
  });
  if (!signedIn.ok) throw new Error(`Email code sign-in answered ${signedIn.status}`);
  const cookie = signedIn.headers
    .getSetCookie()
    .map((entry) => entry.split(";", 1)[0])
    .join("; ");
  const consent = new URL(oauthResponse.parse(await signedIn.json()).url);
  check(
    `Sign-in resumes OAuth at consent for ${email}`,
    Boolean(cookie) && consent.origin === web.origin && consent.pathname === "/oauth/consent",
  );
  check(
    `Web app serves the consent page for ${email}`,
    (await send(consent, { headers: { Cookie: cookie } })).ok,
  );

  const approved = await oauthPost(
    issuer,
    "/oauth2/consent",
    {
      accept: true,
      oauth_query: consent.search.slice(1),
    },
    cookie,
  );
  if (!approved.ok) throw new Error(`Consent answered ${approved.status}`);
  const callback = new URL(oauthResponse.parse(await approved.json()).url);
  check(
    `Consent returns an authorization code for ${email}`,
    callback.origin === redirect.origin &&
      callback.pathname === redirect.pathname &&
      callback.searchParams.get("state") === credentials.state(),
  );
  const code = callback.searchParams.get("code");
  if (!code) throw new Error("Consent did not issue an authorization code");
  return { code, iss: callback.searchParams.get("iss") ?? undefined, cookie };
}

interface ToolRequest {
  headers: Headers;
  body: string;
}

async function callWhoAmI(
  url: URL,
  token: string,
  revision: typeof legacy | typeof modern,
  wire: ToolRequest[] = [],
) {
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: authorization(token) } },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST") {
        wire.push({ headers: request.headers, body: await request.clone().text() });
      }
      return send(request);
    },
  });
  const client = new Client(
    { name: "openjii-mcp-check", version: "1.0" },
    {
      versionNegotiation: { mode: revision === modern ? { pin: modern } : "legacy" },
    },
  );
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    if (!tools.some((tool) => tool.name === whoAmI)) throw new Error("who_am_i is missing");
    const result = await client.callTool({ name: whoAmI, arguments: {} });
    if (result.isError) throw new Error("who_am_i returned an error");
    return zWhoAmIOutput.parse(result.structuredContent);
  } finally {
    await client.close();
  }
}

function post(url = resource, headers: HeadersInit = {}) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Content-Type", "application/json");
  requestHeaders.set("Accept", "application/json, text/event-stream");
  requestHeaders.set("MCP-Protocol-Version", legacy);
  return send(url, { method: "POST", headers: requestHeaders, body: JSON.stringify(toolCall) });
}

function rawPost(body: string, token: string, headers: Record<string, string> = {}) {
  const request = resource.protocol === "https:" ? httpsRequest : httpRequest;
  const start = performance.now();
  return new Promise<{ status: number; firstEventMs?: number }>((resolve, reject) => {
    const outgoing = request(
      resource,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          Authorization: authorization(token),
          "User-Agent": userAgent,
          ...headers,
        },
        signal: AbortSignal.timeout(30_000),
      },
      (incoming) => {
        let firstEventMs: number | undefined;
        if (incoming.headers["content-type"]?.startsWith("text/event-stream")) {
          let events = "";
          incoming.setEncoding("utf8").on("data", (chunk: string) => {
            if (firstEventMs !== undefined) return;
            events += chunk;
            if (/^data: [^\r\n]+\r?\n\r?\n/m.test(events)) {
              firstEventMs = Math.round(performance.now() - start);
            }
          });
        }
        incoming.on("error", reject);
        incoming.on("end", () => resolve({ status: incoming.statusCode ?? 0, firstEventMs }));
        incoming.resume();
      },
    );
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

async function expectStatus(label: string, response: Promise<Response>, status: number) {
  const answer = await response;
  await answer.arrayBuffer();
  check(label, answer.status === status, String(answer.status));
}

async function main() {
  local(api);
  local(web);
  if (process.argv.includes("--flag-off")) {
    const disabled = await post();
    check(
      "Flag off refuses requests with plain text",
      disabled.status === 403 &&
        disabled.headers.get("WWW-Authenticate") === null &&
        (await disabled.text()) === "External agent access is currently disabled",
    );
    for (const suffix of ["/mcp", ""]) {
      await expectStatus(
        `Flag off hides resource metadata at suffix ${suffix || "/"}`,
        send(new URL(`/.well-known/oauth-protected-resource${suffix}`, api)),
        404,
      );
    }
    return;
  }

  const secondOrigin = process.env.MCP_SECOND_ORIGIN;
  if (!secondOrigin) throw new Error("MCP_SECOND_ORIGIN must name the second backend");
  const second = new URL("/mcp", secondOrigin);
  local(second);
  if (second.origin === resource.origin) throw new Error("MCP_SECOND_ORIGIN must be distinct");

  const challenge = await post();
  const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(challenge);
  check(
    "No token receives the read-only Bearer challenge",
    challenge.status === 401 &&
      resourceMetadataUrl?.href ===
        new URL("/.well-known/oauth-protected-resource/mcp", api).href &&
      scope === MCP_SCOPES.read,
    String(challenge.status),
  );
  await challenge.arrayBuffer();

  const { authorizationServerMetadata, resourceMetadata } = await discoverOAuthServerInfo(
    resource,
    {
      resourceMetadataUrl,
      fetchFn: send,
    },
  );
  const issuer = authorizationServerMetadata?.issuer;
  check(
    "SDK discovers the issuer from the MCP address",
    issuer === new URL("/api/v1/auth", api).href && resourceMetadata?.resource === resource.href,
  );
  check(
    "Protected resource metadata advertises only openjii:read",
    resourceMetadata.scopes_supported?.join(" ") === scope,
  );
  check(
    "Root authorization server metadata offers offline access and CIMD",
    authorizationServerMetadata?.scopes_supported?.includes("offline_access") === true &&
      authorizationServerMetadata.client_id_metadata_document_supported === true,
  );

  const { DATABASE_URL: databaseUrl, AUTH_SECRET: authSecret } = process.env;
  if (!databaseUrl || !authSecret)
    throw new Error("Set DATABASE_URL and AUTH_SECRET for the local backend");
  assertLocalDatabase(databaseUrl, {});
  const { db, eq, oauthClients, oauthClientResources } = await import("@repo/database");
  const clientId = randomUUID();
  try {
    await db.insert(oauthClients).values({
      clientId,
      name: "openJII local MCP check",
      redirectUris: [redirect.href],
      tokenEndpointAuthMethod: "none",
      grantTypes: ["authorization_code", "refresh_token"],
      requirePKCE: true,
      scopes: defaultOAuthScopes,
    });
    await db.insert(oauthClientResources).values({ clientId, resourceId: resource.href });

    const connect = async (email: string, omitScope = false) => {
      const credentials = new CheckClientCredentials(clientId);
      const options = { serverUrl: resource, resourceMetadataUrl, scope, fetchFn: send };
      if ((await auth(credentials, options)) !== "REDIRECT")
        throw new Error("Expected OAuth redirect");
      if (!omitScope) {
        check(
          "SDK adds offline_access to the challenge scope",
          credentials.authorizationUrl?.searchParams.get("scope") === `${scope} offline_access`,
        );
      }
      const { code, iss, cookie } = await signInAndApprove(
        credentials,
        issuer,
        email,
        databaseUrl,
        authSecret,
        omitScope,
      );
      const result = await auth(credentials, { ...options, authorizationCode: code, iss });
      const tokens = credentials.tokens();
      check(
        `SDK exchanges the code and gets a refresh token for ${email}`,
        result === "AUTHORIZED" && Boolean(tokens?.refresh_token) && tokens !== undefined,
      );
      const claims = jwtClaims.parse(
        JSON.parse(Buffer.from(tokens.access_token.split(".")[1] ?? "", "base64url").toString()),
      );
      check(
        `Access token has the MCP audience for ${email}`,
        [claims.aud].flat().includes(resource.href),
      );
      const expected = omitScope ? defaultOAuthScopes : [MCP_SCOPES.read, "offline_access"];
      check(
        `Granted scopes for ${email}`,
        claims.scope.split(" ").sort().join(" ") === [...expected].sort().join(" "),
        claims.scope,
      );
      return { cookie, tokens, credentials, options };
    };

    const ownerEmail = "seed@openjii.local";
    const otherEmail = "newcomer@openjii.local";
    const owner = await connect(ownerEmail);
    const other = await connect(otherEmail, true);
    const token = owner.tokens.access_token;
    await expectStatus("Cookie alone", post(resource, { Cookie: owner.cookie }), 401);
    const apiKeyResponse = await oauthPost(
      issuer,
      "/api-key/create",
      { name: "Local MCP check" },
      owner.cookie,
    );
    if (!apiKeyResponse.ok)
      throw new Error(`Create local API key answered ${apiKeyResponse.status}`);
    const { id, key } = z
      .object({ id: z.string(), key: z.string() })
      .parse(await apiKeyResponse.json());
    try {
      await expectStatus("API key alone", post(resource, { "x-api-key": key }), 401);
    } finally {
      await oauthPost(issuer, "/api-key/delete", { keyId: id }, owner.cookie);
    }
    const [header, payload, signature] = token.split(".");
    const tampered = `${header}.${payload}.${signature?.[0] === "A" ? "B" : "A"}${signature?.slice(1)}`;
    await expectStatus(
      "Tampered access token",
      post(resource, { Authorization: authorization(tampered) }),
      401,
    );

    for (const [path, status] of [
      ["/MCP", 404],
      ["/mcp/", 404],
      ["/mcp?x=1", 200],
    ] as const) {
      await expectStatus(
        path,
        post(new URL(path, api), { Authorization: authorization(token) }),
        status,
      );
    }
    for (const [scheme, status] of [
      ["Bearer", 200],
      ["bearer", 200],
      ["Bearer   ", 401],
    ] as const) {
      await expectStatus(
        `Authorization scheme ${JSON.stringify(scheme)}`,
        post(resource, { Authorization: `${scheme} ${token}` }),
        status,
      );
    }

    const legacyWire: ToolRequest[] = [];
    const ownerAccount = await callWhoAmI(resource, token, legacy, legacyWire);
    check(
      "2025 SDK handshake and who_am_i return the seed account",
      legacyWire.some(({ body }) => body.includes('"method":"initialize"')) &&
        ownerAccount.user.email === ownerEmail &&
        ownerAccount.organizations.length > 0,
    );

    const modernWire: ToolRequest[] = [];
    const otherAccount = await callWhoAmI(resource, other.tokens.access_token, modern, modernWire);
    const modernCall = modernWire.find(({ headers }) => headers.get("MCP-Method") === "tools/call");
    check(
      "2026 SDK sends all three MCP headers and no handshake",
      modernCall?.headers.get("MCP-Protocol-Version") === modern &&
        modernCall.headers.get("MCP-Name") === whoAmI &&
        modernWire.every(({ body }) => !body.includes('"method":"initialize"')),
    );
    check(
      "who_am_i returns the second researcher's own account",
      otherAccount.user.email === otherEmail &&
        otherAccount.user.id !== ownerAccount.user.id &&
        otherAccount.organizations.some((org) => org.isPersonal),
    );

    const strippedModern = await rawPost(modernCall.body, token);
    check(
      "2026 request without the MCP and Accept headers",
      strippedModern.status === 400,
      String(strippedModern.status),
    );
    const strippedLegacy = await rawPost(JSON.stringify(toolCall), token);
    check(
      "2025 request without the MCP and Accept headers",
      strippedLegacy.status === 406,
      String(strippedLegacy.status),
    );
    const legacyStream = await rawPost(JSON.stringify(toolCall), token, {
      "MCP-Protocol-Version": legacy,
      Accept: "text/event-stream, application/json",
    });
    check(
      "2025 SSE first data event arrives within 60 seconds",
      legacyStream.status === 200 &&
        legacyStream.firstEventMs !== undefined &&
        legacyStream.firstEventMs < 60_000,
      legacyStream.firstEventMs === undefined ? "no data event" : `${legacyStream.firstEventMs} ms`,
    );

    const accounts: string[] = [];
    for (const url of [resource, second, resource, second]) {
      accounts.push((await callWhoAmI(url, token, modern)).user.id);
    }
    check(
      "One token works on alternating backend processes",
      accounts.every((id) => id === ownerAccount.user.id),
      "4 calls",
    );

    const refreshed = await auth(owner.credentials, owner.options);
    const renewed = owner.credentials.tokens();
    check(
      "SDK refreshes the grant and rotates the refresh token",
      refreshed === "AUTHORIZED" &&
        Boolean(renewed?.refresh_token) &&
        renewed !== undefined &&
        renewed.refresh_token !== owner.tokens.refresh_token,
    );
    check(
      "The refreshed access token calls who_am_i",
      (await callWhoAmI(resource, renewed.access_token, modern)).user.id === ownerAccount.user.id,
    );
  } finally {
    try {
      await db.delete(oauthClients).where(eq(oauthClients.clientId, clientId));
    } finally {
      await db.$client.end();
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(`FAIL ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
