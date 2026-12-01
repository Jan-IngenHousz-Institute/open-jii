/**
 * Spike harness: plays an MCP client against a running backend with the SDK's own OAuth client,
 * and stands in for the browser's sign-in and consent screens over HTTP.
 *
 *   ../../tooling/devkit/node_modules/.bin/tsx scripts/mcp-spike-e2e.mts
 *
 * Reads NEXT_PUBLIC_API_URL and NEXT_PUBLIC_BASE_URL; MCP_SECOND_ORIGIN names a second backend
 * instance to alternate calls with.
 */
import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import type { OAuthClientProvider } from "@modelcontextprotocol/client";

// Resolved at run time: the devkit is outside this package's sources.
const devkitLogin = new URL("../../../tooling/devkit/src/commands/login.ts", import.meta.url).href;
const { loginLocal } = (await import(devkitLogin)) as {
  loginLocal: (email: string, dependencies: { env: NodeJS.ProcessEnv }) => Promise<string>;
};

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";
const WEB = process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000";
const AUTH = `${API}/api/v1/auth`;
const MCP = `${API}/mcp`;
const REDIRECT = "http://127.0.0.1:8976/callback";
const PRIVATE_EXPERIMENT = "[Seed] Greenhouse Tomato Trial";

const results: { check: string; ok: boolean; detail: string }[] = [];
function record(check: string, ok: boolean, detail = "") {
  results.push({ check, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${check}${detail ? `  -> ${detail}` : ""}`);
}

const wire: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
const loggingFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const headers = Object.fromEntries(request.headers);
  if (headers.authorization) headers.authorization = "Bearer <token>";
  wire.push({
    method: request.method,
    url: request.url,
    headers,
    body: request.body ? await request.clone().text() : undefined,
  });
  return fetch(request);
};

/** The browser's part: an already signed-in researcher lands on consent and accepts. */
async function approve(authorizationUrl: URL, cookie: string): Promise<URLSearchParams> {
  // A navigation gets a 302; a fetch gets the same target as JSON.
  const first = await fetch(authorizationUrl, {
    headers: { cookie, accept: "text/html", "sec-fetch-mode": "navigate" },
    redirect: "manual",
  });
  let location = first.headers.get("location");
  if (!location) {
    const answer = (await first.json()) as { url?: string };
    if (!answer.url)
      throw new Error(`authorize answered ${first.status}: ${JSON.stringify(answer)}`);
    location = answer.url;
  }
  const landed = new URL(location, AUTH);
  if (landed.href.startsWith(REDIRECT)) return landed.searchParams;

  const consent = await fetch(`${AUTH}/oauth2/consent`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json", origin: WEB },
    body: JSON.stringify({ accept: true, oauth_query: landed.search.slice(1) }),
  });
  const body = (await consent.json()) as { url?: string; redirect_uri?: string; message?: string };
  const next = body.url ?? body.redirect_uri;
  if (!next) throw new Error(`consent answered ${consent.status}: ${JSON.stringify(body)}`);
  return new URL(next).searchParams;
}

class HeadlessProvider implements OAuthClientProvider {
  private client?: Awaited<ReturnType<NonNullable<OAuthClientProvider["clientInformation"]>>>;
  private stored?: Awaited<ReturnType<OAuthClientProvider["tokens"]>>;
  private verifier = "";
  pendingCode?: Promise<URLSearchParams>;
  consentLanding?: string;

  constructor(
    private readonly cookie: string,
    private readonly scope: string,
  ) {}

  get redirectUrl() {
    return REDIRECT;
  }
  get clientMetadata() {
    return {
      client_name: "openJII MCP spike client",
      redirect_uris: [REDIRECT],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: this.scope,
    };
  }
  clientInformation() {
    return this.client;
  }
  saveClientInformation(info: NonNullable<typeof this.client>) {
    this.client = info;
  }
  tokens() {
    return this.stored;
  }
  saveTokens(tokens: NonNullable<typeof this.stored>) {
    this.stored = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.consentLanding = url.href;
    this.pendingCode = approve(url, this.cookie);
  }
  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }
  codeVerifier() {
    return this.verifier;
  }
}

async function connect(cookie: string, scope: string, pin?: string) {
  const url = MCP;
  const provider = new HeadlessProvider(cookie, scope);
  const open = () =>
    new StreamableHTTPClientTransport(new URL(url), {
      authProvider: provider,
      fetch: loggingFetch,
    });
  const client = () =>
    new Client(
      { name: "openjii-mcp-spike", version: "0.0.0" },
      pin ? { versionNegotiation: { mode: { pin } } } : undefined,
    );

  let transport = open();
  let connected = client();
  try {
    await connected.connect(transport);
    await connected.listTools();
  } catch (error) {
    if (!(error instanceof UnauthorizedError) || !provider.pendingCode) throw error;
    await transport.finishAuth(await provider.pendingCode);
    transport = open();
    connected = client();
    await connected.connect(transport);
  }
  return { client: connected, provider, transport };
}

type Connection = Awaited<ReturnType<typeof connect>>;

/** Calls a tool; when the endpoint asks for more scope, plays the consent again and retries. */
async function callWithStepUp(connection: Connection, name: string, args: Record<string, unknown>) {
  const before = connection.provider.pendingCode;
  try {
    return {
      result: await connection.client.callTool({ name, arguments: args }),
      steppedUp: false,
    };
  } catch (error) {
    const pending = connection.provider.pendingCode;
    if (!(error instanceof UnauthorizedError) || !pending || pending === before) throw error;
    await connection.transport.finishAuth(await pending);
    return { result: await connection.client.callTool({ name, arguments: args }), steppedUp: true };
  }
}

function scopeOf(connection: Connection): string {
  const token = connection.provider.tokens()?.access_token ?? "..";
  const payload = JSON.parse(
    Buffer.from(token.split(".")[1] ?? "", "base64url").toString() || "{}",
  );
  return String((payload as { scope?: string }).scope);
}

function text(result: { content?: unknown }): string {
  const blocks = (result.content ?? []) as { type: string; text?: string }[];
  return blocks.map((block) => block.text ?? "").join(" ");
}

async function rawPost(body: unknown, headers: Record<string, string>, url = MCP) {
  return fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const env = { ...process.env, NEXT_PUBLIC_API_URL: API, NEXT_PUBLIC_BASE_URL: WEB };
const ownerCookie = await loginLocal("seed@openjii.local", { env });
const outsiderCookie = await loginLocal("newcomer@openjii.local", { env });

// 1. Discovery, registration, PKCE, consent and token, driven by the SDK from a bare URL.
const owner = await connect(ownerCookie, "openid offline_access openjii:read");
const tokens = owner.provider.tokens();
const claims = JSON.parse(
  Buffer.from((tokens?.access_token ?? "..").split(".")[1] ?? "", "base64url").toString() || "{}",
) as Record<string, unknown>;
record(
  "SDK client reaches a token from only the MCP URL",
  Boolean(tokens?.access_token),
  `aud=${JSON.stringify(claims.aud)} scope="${String(claims.scope)}" expires_in=${String(tokens?.expires_in)}`,
);
record("Refresh token issued", Boolean(tokens?.refresh_token));

// 2. Tools.
const listed = await owner.client.listTools();
record("tools/list", listed.tools.length >= 4, listed.tools.map((tool) => tool.name).join(", "));

const search = await owner.client.callTool({ name: "search", arguments: { query: "wheat" } });
if (!search.structuredContent) throw new Error(`search failed: ${text(search)}`);
const hits = (search.structuredContent as { results: { type: string; title: string }[] }).results;
record("search returns structured results", hits.length > 0, `${hits[0]?.type}: ${hits[0]?.title}`);

const list = await owner.client.callTool({ name: "list_experiments", arguments: { pageSize: 50 } });
const experiments = (
  list.structuredContent as { experiments: { id: string; name: string; visibility: string }[] }
).experiments;
const secret = experiments.find((experiment) => experiment.name === PRIVATE_EXPERIMENT);
record("Owner lists their private experiment", Boolean(secret), `${experiments.length} rows`);

const read = await owner.client.callTool({
  name: "get_experiment",
  arguments: { id: secret?.id },
});
record("Owner reads the private experiment", !read.isError, text(read).slice(0, 60));

// 3. A read-only token meets a write tool: the endpoint asks for more scope.
const stepUp = await rawPost(
  {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "describe_experiment", arguments: { id: secret?.id, description: "x" } },
  },
  { authorization: `Bearer ${tokens?.access_token}`, "mcp-protocol-version": "2025-11-25" },
);
record(
  "Read-only token is challenged on a write tool",
  stepUp.status === 403,
  `${stepUp.status} ${stepUp.headers.get("www-authenticate") ?? ""}`.slice(0, 150),
);

// 4. Another researcher: sees less, and gaining write scope does not gain them access.
const outsider = await connect(outsiderCookie, "openid offline_access openjii:read openjii:write");
const outsiderList = await outsider.client.callTool({
  name: "list_experiments",
  arguments: { pageSize: 50 },
});
const visible = (outsiderList.structuredContent as { experiments: { name: string }[] }).experiments;
record(
  "Outsider's list leaves the private experiment out",
  !visible.some((experiment) => experiment.name === PRIVATE_EXPERIMENT),
  `${visible.length} rows against the owner's ${experiments.length}`,
);
const denied = await outsider.client.callTool({
  name: "get_experiment",
  arguments: { id: secret?.id },
});
record("Outsider cannot read it by id", denied.isError === true, text(denied));
const publicOne = experiments.find((experiment) => experiment.visibility === "public");
const deniedWrite = await callWithStepUp(outsider, "describe_experiment", {
  id: publicOne?.id,
  description: "rewritten by an outsider",
});
record(
  "SDK steps up to write scope on its own when a write tool is called",
  deniedWrite.steppedUp,
  `scope now "${scopeOf(outsider)}"`,
);
record(
  "Outsider with write scope still cannot edit a public experiment",
  deniedWrite.result.isError === true,
  text(deniedWrite.result),
);

// 5. The owner steps up the same way, and can.
const stamp = `Set through MCP at ${new Date().toISOString()}`;
const written = await callWithStepUp(owner, "describe_experiment", {
  id: secret?.id,
  description: stamp,
});
record(
  "Owner edits after stepping up",
  (written.result.structuredContent as { description?: string } | undefined)?.description === stamp,
  `stepped up: ${written.steppedUp}`,
);

// 5b. The same server on the 2026-07-28 revision: no handshake, every request self-describing.
const before = wire.length;
const modernClient = await connect(ownerCookie, "openid offline_access openjii:read", "2026-07-28");
const modernSearch = await modernClient.client.callTool({
  name: "search",
  arguments: { query: "wheat" },
});
const modernWire = wire.slice(before).filter((entry) => entry.url === MCP);
record(
  "2026-07-28 client: tool call with no initialize",
  !modernSearch.isError && !modernWire.some((entry) => entry.body?.includes('"initialize"')),
  `methods sent: ${modernWire.map((entry) => (JSON.parse(entry.body ?? "{}") as { method?: string }).method).join(", ")}`,
);

// 6. What the endpoint refuses.
const noToken = await rawPost({ jsonrpc: "2.0", id: 1, method: "tools/list" }, {});
record("No token", noToken.status === 401, noToken.headers.get("www-authenticate")?.slice(0, 90));
const cookieOnly = await rawPost(
  { jsonrpc: "2.0", id: 1, method: "tools/list" },
  { cookie: ownerCookie },
);
record("A web session cookie is not a credential here", cookieOnly.status === 401);
const forged = `${(tokens?.access_token ?? "").slice(0, -6)}AAAAAA`;
const tampered = await rawPost(
  { jsonrpc: "2.0", id: 1, method: "tools/list" },
  { authorization: `Bearer ${forged}` },
);
record("Tampered token", tampered.status === 401);

// 7. No session anywhere: the 2025 handshake gets no session id, and a bare call works without one.
const init = await rawPost(
  {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "legacy", version: "0" },
    },
  },
  { authorization: `Bearer ${tokens?.access_token}` },
);
record(
  "2025 client: initialize returns no Mcp-Session-Id",
  init.status === 200 && !init.headers.get("mcp-session-id"),
  `status ${init.status}`,
);
const bare = await rawPost(
  { jsonrpc: "2.0", id: 2, method: "tools/list" },
  { authorization: `Bearer ${tokens?.access_token}`, "mcp-protocol-version": "2025-11-25" },
);
record("2025 client: tools/list with no prior initialize on this connection", bare.status === 200);

const second = process.env.MCP_SECOND_ORIGIN;
if (second) {
  const alternating: number[] = [];
  for (let index = 0; index < 6; index++) {
    const target = index % 2 === 0 ? MCP : `${second}/mcp`;
    const response = await rawPost(
      {
        jsonrpc: "2.0",
        id: index,
        method: "tools/call",
        params: { name: "search", arguments: { query: "wheat" } },
      },
      { authorization: `Bearer ${tokens?.access_token}`, "mcp-protocol-version": "2025-11-25" },
      target,
    );
    alternating.push(response.status);
  }
  record(
    "Same token alternating between two backend processes",
    alternating.every((status) => status === 200),
    alternating.join(" "),
  );
}

// 7b. What the API's CloudFront distribution forwards today: Authorization and Content-Type, but
// not Accept and not the MCP headers. Sent over a raw socket, since fetch always adds Accept.
const { request: httpRequest } = await import("node:http");
function stripped(body: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const outgoing = httpRequest(
      MCP,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
          authorization: `Bearer ${owner.provider.tokens()?.access_token}`,
        },
      },
      (incoming) => {
        let received = "";
        incoming.on("data", (chunk: Buffer) => (received += chunk.toString()));
        incoming.on("end", () => resolve({ status: incoming.statusCode ?? 0, text: received }));
      },
    );
    outgoing.on("error", reject);
    outgoing.end(payload);
  });
}
const modernBody = JSON.parse(
  modernWire.find((entry) => entry.body?.includes('"tools/call"'))?.body ?? "{}",
) as unknown;
const strippedModern = await stripped(modernBody);
record(
  "Known gap: a 2026-07-28 call with only the headers CloudFront forwards today is refused",
  strippedModern.status === 400,
  `status ${strippedModern.status} ${strippedModern.text.slice(0, 140)}`,
);
const strippedLegacy = await stripped({ jsonrpc: "2.0", id: 9, method: "tools/list" });
record(
  "Known gap: a 2025 call with only the headers CloudFront forwards today is refused",
  strippedLegacy.status === 406,
  `status ${strippedLegacy.status} ${strippedLegacy.text.slice(0, 140)}`,
);

// 8. Refresh.
const refreshed = await fetch(`${AUTH}/oauth2/token`, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: tokens?.refresh_token ?? "",
    client_id: owner.provider.clientInformation()?.client_id ?? "",
    resource: MCP,
  }),
});
record(
  "Refresh token exchanges for a new access token",
  refreshed.status === 200,
  `status ${refreshed.status}`,
);

const modern = modernWire.find((entry) => entry.body?.includes('"tools/call"'));
console.log("\n--- one 2026-07-28 tools/call as the SDK client sent it");
console.log(JSON.stringify({ ...modern, body: JSON.parse(modern?.body ?? "{}") }, null, 2));
console.log("\n--- OAuth requests the SDK made, in order");
for (const entry of wire
  .slice(0, before)
  .filter((item) => item.url !== MCP)
  .slice(0, 8)) {
  console.log(`${entry.method} ${entry.url.split("?")[0]}`);
}
console.log(`\nconsent landing: ${owner.provider.consentLanding?.split("?")[0]}`);

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
await Promise.all([owner.client.close(), outsider.client.close(), modernClient.client.close()]);
process.exit(failed.length ? 1 : 0);
