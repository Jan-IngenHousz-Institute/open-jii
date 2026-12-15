import {
  auth,
  Client,
  discoverOAuthServerInfo,
  extractWWWAuthenticateParams,
  specTypeSchemas,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import type {
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { createORPCClient } from "@orpc/client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { zListExperimentsToolOutput } from "@repo/api/domains/experiment/experiment.tools.schema";
import { zFetchToolOutput } from "@repo/api/domains/search/fetch.tools.schema";
import { zSearchToolOutput } from "@repo/api/domains/search/search.tools.schema";
import { zWhoAmIOutput } from "@repo/api/domains/user/user.tools.schema";
import { MCP_SCOPES, defaultOAuthScopes } from "@repo/auth/mcp";
import { assertLocalDatabase, readLatestSignInOtp } from "@repo/devkit/otp";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { createDpopProofSigner } from "./dpop-proof.mts";

const redirect = new URL("/mcp-check/callback", "http://127.0.0.1:8976");
const legacy = "2025-11-25";
const modern = "2026-07-28";
const userAgent = "openJII-MCP-check/1.0";
const whoAmI = TOOL_REGISTRY.who_am_i.name;
const toolCall = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: whoAmI } };
const authorization = (token: string) => `Bearer ${token}`;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const allowedOrigins = new Set<string>();

const oauthResponse = z.object({ url: z.string().url() });
const jwtClaims = z.object({ aud: z.union([z.string(), z.array(z.string())]), scope: z.string() });

let stage = "Validate local configuration";
let lastStatus: number | undefined;

class CheckFailure extends Error {
  constructor(label = stage, status = lastStatus) {
    super(`${label} (${status === undefined ? "no HTTP status" : `HTTP ${status}`})`);
  }
}

function begin(label: string) {
  stage = label;
  lastStatus = undefined;
}

function check(label: string, passed: boolean, detail?: string): asserts passed {
  if (!passed) throw new CheckFailure(label);
  console.log(`PASS ${label}${detail ? ` (${detail})` : ""}`);
}

function readLocalAddress(setting: string, value: string) {
  const url = URL.parse(value);
  if (!url) throw new CheckFailure(`${stage}: ${setting} is malformed`);
  if (
    url.username ||
    url.password ||
    !["http:", "https:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    throw new CheckFailure("The maintained sign-in check requires a local stack");
  }
  allowedOrigins.add(url.origin);
  return url;
}

function assertAllowedOrigin(url: URL) {
  if (url.username || url.password || !allowedOrigins.has(url.origin)) {
    throw new CheckFailure(`${stage}: refused an unexpected origin`);
  }
}

async function send(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, {
    signal: AbortSignal.timeout(30_000),
    ...init,
    redirect: "manual",
  });
  const destination = new URL(request.url);
  assertAllowedOrigin(destination);
  request.headers.set("User-Agent", userAgent);
  const response = await fetch(request);
  lastStatus = response.status;
  const location = response.headers.get("Location");
  if (location && redirectStatuses.has(response.status)) {
    assertAllowedOrigin(new URL(location, destination));
  }
  return response;
}

async function sendOAuth(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const response = await send(request);
  if (request.method === "POST") {
    // Keep token-exchange diagnostics to the stage and HTTP status.
    if (!response.ok) throw new CheckFailure();
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => undefined);
    if (specTypeSchemas.OAuthTokens["~standard"].validate(body).issues) throw new CheckFailure();
  }
  return response;
}

async function visitWebPage(web: URL, url: URL, path: string, label: string, cookie?: string) {
  begin(label);
  for (let hop = 0; hop <= 5; hop++) {
    if (url.origin !== web.origin) throw new CheckFailure();
    const response = await send(url, { headers: cookie ? { Cookie: cookie } : undefined });
    const location = response.headers.get("Location");
    await response.body?.cancel();
    if (location && redirectStatuses.has(response.status)) {
      url = new URL(location, url);
      continue;
    }

    const localized = /^\/[a-z]{2}-[A-Z]{2}(?=\/)/;
    check(label, response.ok && new URL(response.url).pathname.replace(localized, "") === path);
    return;
  }
  throw new CheckFailure(`${label}: redirect limit reached`);
}

function oauthPost(web: URL, issuer: string, path: string, body: object, cookie?: string) {
  return send(`${issuer}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: web.origin,
      ...(cookie && { Cookie: cookie }),
    },
    body: JSON.stringify(body),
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
  { api, web }: { api: URL; web: URL },
  issuer: string,
  email: string,
  databaseUrl: string,
  authSecret: string,
  omitScope = false,
) {
  begin(`Authorize ${email}`);
  const authUrl = credentials.authorizationUrl;
  if (authUrl?.origin !== api.origin) throw new CheckFailure();
  if (omitScope) authUrl.searchParams.delete("scope");

  const authorize = await send(authUrl, { headers: { Accept: "text/html" } });
  const loginLocation =
    authorize.headers.get("Location") ??
    (authorize.ok ? oauthResponse.parse(await authorize.json()).url : undefined);
  const login = loginLocation ? new URL(loginLocation) : undefined;
  check(
    `Authorize sends ${email} to sign-in`,
    login?.origin === web.origin && login.pathname === "/login",
    String(authorize.status),
  );
  await visitWebPage(web, login, "/login", `Web app serves the sign-in page for ${email}`);

  begin(`Send a sign-in code for ${email}`);
  const sent = await oauthPost(web, issuer, "/email-otp/send-verification-otp", {
    email,
    type: "sign-in",
  });
  if (!sent.ok) throw new CheckFailure();
  begin(`Read the local sign-in code for ${email}`);
  const otp = await readLatestSignInOtp(databaseUrl, email, authSecret);
  begin(`Sign in with the email code for ${email}`);
  const signedIn = await oauthPost(web, issuer, "/sign-in/email-otp", {
    email,
    otp,
    oauth_query: login.search.slice(1),
  });
  if (!signedIn.ok) throw new CheckFailure();
  const cookie = signedIn.headers
    .getSetCookie()
    .map((entry) => entry.split(";", 1)[0])
    .join("; ");
  const consent = new URL(oauthResponse.parse(await signedIn.json()).url);
  check(
    `Sign-in resumes OAuth at consent for ${email}`,
    Boolean(cookie) && consent.origin === web.origin && consent.pathname === "/oauth/consent",
  );
  await visitWebPage(
    web,
    consent,
    "/oauth/consent",
    `Web app serves the consent page for ${email}`,
    cookie,
  );

  begin(`Approve the OAuth request for ${email}`);
  const approved = await oauthPost(
    web,
    issuer,
    "/oauth2/consent",
    {
      accept: true,
      oauth_query: consent.search.slice(1),
    },
    cookie,
  );
  if (!approved.ok) throw new CheckFailure();
  const callback = new URL(oauthResponse.parse(await approved.json()).url);
  const code = callback.searchParams.get("code");
  check(
    `Consent returns an authorization code for ${email}`,
    callback.origin === redirect.origin &&
      callback.pathname === redirect.pathname &&
      callback.searchParams.get("state") === credentials.state() &&
      !!code,
  );
  return { code, iss: callback.searchParams.get("iss") ?? undefined, cookie };
}

interface ToolRequest {
  origin: string;
  headers: Headers;
  body: string;
}

async function withMcpClient<T>(
  url: URL,
  token: string,
  revision: typeof legacy | typeof modern,
  run: (client: Client) => Promise<T>,
  wire: ToolRequest[] = [],
  alternate?: URL,
): Promise<T> {
  begin(`Connect the ${revision} MCP client`);
  let nextTarget = url;
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: authorization(token) } },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST") return send(request);

      const outgoing = alternate ? new Request(nextTarget, request) : request;
      if (alternate) nextTarget = nextTarget === url ? alternate : url;
      wire.push({
        origin: new URL(outgoing.url).origin,
        headers: outgoing.headers,
        body: await outgoing.clone().text(),
      });
      return send(outgoing);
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
    if (revision === legacy && transport.protocolVersion !== legacy) {
      throw new CheckFailure(`Negotiate MCP ${legacy}`);
    }
    return await run(client);
  } finally {
    await client.close();
  }
}

function callWhoAmI(
  url: URL,
  token: string,
  revision: typeof legacy | typeof modern,
  wire?: ToolRequest[],
  alternate?: URL,
) {
  return withMcpClient(
    url,
    token,
    revision,
    async (client) => {
      begin("List MCP tools");
      const { tools } = await client.listTools();
      if (!tools.some((tool) => tool.name === whoAmI)) throw new CheckFailure("List who_am_i");
      begin("Call who_am_i");
      const result = await client.callTool({ name: whoAmI, arguments: {} });
      if (result.isError) throw new CheckFailure();
      return zWhoAmIOutput.parse(result.structuredContent);
    },
    wire,
    alternate,
  );
}

async function checkExperimentTools(
  client: Client,
  web: URL,
  email: string,
  seesPrivateTrial: boolean,
) {
  begin(`Search experiments for ${email}`);
  const publicTrial = "[Seed] Winter Wheat Phenotyping";
  const privateTrial = "[Seed] Greenhouse Tomato Trial";
  const search = await client.callTool({
    name: TOOL_REGISTRY.search.name,
    arguments: { query: "Winter Wheat Phenotyping" },
  });
  if (search.isError) throw new CheckFailure();
  const match = zSearchToolOutput
    .parse(search.structuredContent)
    .results.find((item) => item.type === "experiment" && item.title === publicTrial);
  check(
    `Search finds the public trial for ${email}`,
    match !== undefined && match.url === new URL(`/platform/experiments/${match.id}`, web).href,
  );

  begin(`List experiments for ${email}`);
  const pageSize = 2;
  const listPage = async (page: number) => {
    const listed = await client.callTool({
      name: TOOL_REGISTRY.list_experiments.name,
      arguments: { page, pageSize },
    });
    if (listed.isError) throw new CheckFailure();
    const result = zListExperimentsToolOutput.parse(listed.structuredContent);
    if (result.page !== page || result.pageSize !== pageSize) {
      throw new CheckFailure("List returned a different page or page size");
    }
    return result;
  };
  const first = await listPage(1);
  const items = [...first.items];
  for (let page = 2; page <= first.totalPages; page++) {
    const next = await listPage(page);
    if (next.totalCount !== first.totalCount || next.totalPages !== first.totalPages) {
      throw new CheckFailure("List totals changed between pages");
    }
    items.push(...next.items);
  }
  check(
    `List shows the expected experiment access for ${email}`,
    first.totalPages === Math.ceil(first.totalCount / first.pageSize) &&
      items.length === first.totalCount &&
      new Set(items.map((item) => item.id)).size === items.length &&
      items.some((item) => item.id === match.id && item.url === match.url) &&
      items.some((item) => item.name === privateTrial) === seesPrivateTrial,
    `${first.totalCount} experiments across ${first.totalPages} pages`,
  );

  begin(`Fetch the public experiment for ${email}`);
  const read = await client.callTool({
    name: TOOL_REGISTRY.fetch.name,
    arguments: { id: match.id, type: match.type },
  });
  if (read.isError) throw new CheckFailure();
  const fetched = zFetchToolOutput.parse(read.structuredContent);
  const experiment = z
    .object({ name: z.string(), visibility: z.string(), description: z.string().nullable() })
    .parse(JSON.parse(fetched.content));
  check(
    `Fetch returns the public experiment for ${email}`,
    fetched.id === match.id &&
      fetched.url === match.url &&
      fetched.uri === `openjii://experiment/${match.id}` &&
      fetched.nextOffset === null &&
      experiment.name === publicTrial &&
      experiment.visibility === "public" &&
      experiment.description !== null,
  );

  begin(`Read the public experiment's address for ${email}`);
  const address = await client.readResource({ uri: fetched.uri });
  check(
    `The address returns the fetch answer for ${email}`,
    address.contents.length === 1 &&
      "text" in address.contents[0] &&
      address.contents[0].text === JSON.stringify(fetched),
  );
}

type Researcher = { cookie: string; token: string };
type CatalogueCase = { name: string; input: Record<string, unknown>; refusesOther?: true };
const listViews = new Map([
  ["protocols.listProtocols", "protocol"],
  ["macros.listMacros", "macro"],
  ["workbooks.listWorkbooks", "workbook"],
]);

/** The path the web client's own oRPC link requests for a read. */
async function webPath(name: string, input: Record<string, unknown>) {
  let requested: URL | undefined;
  const web = createORPCClient<
    Record<string, Record<string, (input: unknown) => Promise<unknown>>>
  >(
    new OpenAPILink(contract, {
      url: "http://web.invalid",
      fetch: (request) => {
        requested = new URL(request.url);
        return Promise.resolve(Response.json(null));
      },
    }),
  );
  const view = listViews.get(name);
  if (view) {
    const { search, scope, filter, ...fields } = input;
    await web.search.globalSearch({
      ...fields,
      view,
      query: search,
      scope: scope ?? (filter === "my" ? "related" : undefined),
    });
  } else {
    const [domain, procedure] = name.split(".");
    await web[domain][procedure](input);
  }
  if (!requested) throw new CheckFailure(`Encode ${name}`);
  return `${requested.pathname}${requested.search}`;
}

async function checkOperationCatalogue(
  resource: URL,
  second: URL,
  owner: Researcher,
  other: Researcher,
) {
  const api = new URL("/", resource);
  const rest = async (path: string, cookie: string, init: RequestInit = {}) => {
    const url = new URL(path, api);
    const response = await send(url, {
      ...init,
      headers: { Cookie: cookie, "Content-Type": "application/json" },
    });
    const body: unknown = await response.json();
    const view = url.searchParams.get("view");
    if (response.ok && url.pathname === "/api/v1/search" && view) {
      return {
        status: response.status,
        body: z.object({ view: z.literal(view), data: z.unknown() }).parse(body).data,
      };
    }
    return { status: response.status, body };
  };
  const ids = z.array(z.object({ id: z.string() }));
  const found = z.object({ operations: z.array(z.object({ name: z.string() })) });

  begin("Create a private workbook with a published version");
  const created = await rest("/api/v1/workbooks", owner.cookie, {
    method: "POST",
    body: JSON.stringify({
      name: `[MCP check] Private workbook ${randomUUID()}`,
      visibility: "private",
    }),
  });
  const workbook = z.object({ id: z.string() }).parse(created.body);
  try {
    const published = await rest(`/api/v1/workbooks/${workbook.id}/versions`, owner.cookie, {
      method: "POST",
    });
    const version = z.object({ id: z.string() }).parse(published.body);

    begin("Read the seed protocol and macro ids");
    const protocols = ids.parse(
      (
        await rest(
          await webPath("protocols.listProtocols", { search: "Chlorophyll Fluorescence" }),
          owner.cookie,
        )
      ).body,
    );
    const macros = ids.parse(
      (await rest(await webPath("macros.listMacros", { search: "Phi2" }), owner.cookie)).body,
    );
    if (!protocols[0] || !macros[0]) throw new CheckFailure("Find the seed protocol and macro");

    const cases: CatalogueCase[] = [
      { name: "protocols.listProtocols", input: {} },
      {
        name: "protocols.listProtocols",
        input: {
          search: "Seed",
          page: 1,
          pageSize: 3,
          visibility: ["public"],
          sort: [{ field: "name", direction: "asc" }],
        },
      },
      { name: "protocols.listCompatibleMacros", input: { id: protocols[0].id } },
      { name: "macros.listMacros", input: {} },
      {
        name: "macros.listMacros",
        input: { search: "Seed", page: 2, pageSize: 3, fields: "summary" },
      },
      { name: "macros.listCompatibleProtocols", input: { id: macros[0].id } },
      { name: "workbooks.listWorkbooks", input: {} },
      { name: "workbooks.listWorkbooks", input: { search: "[MCP check] & ü", page: 1 } },
      { name: "workbooks.listWorkbookVersions", input: { id: workbook.id }, refusesOther: true },
      {
        name: "workbooks.getWorkbookVersion",
        input: { id: workbook.id, versionId: version.id },
        refusesOther: true,
      },
    ];

    for (const revision of [legacy, modern] as const) {
      await withMcpClient(resource, owner.token, revision, async (ownerMcp) => {
        await withMcpClient(resource, other.token, revision, async (otherMcp) => {
          begin(`Find reads over ${revision}`);
          const search = await ownerMcp.callTool({
            name: TOOL_REGISTRY.find_operation.name,
            arguments: { query: "macros compatible with a protocol" },
          });
          const exact = await ownerMcp.callTool({
            name: TOOL_REGISTRY.find_operation.name,
            arguments: { query: "workbooks.getWorkbookVersion" },
          });
          const writes = await ownerMcp.callTool({
            name: TOOL_REGISTRY.find_operation.name,
            arguments: { query: "delete" },
          });
          check(
            `find_operation ranks, looks up and leaves out writes over ${revision}`,
            found.parse(search.structuredContent).operations[0]?.name ===
              "protocols.listCompatibleMacros" &&
              isDeepStrictEqual(
                found.parse(exact.structuredContent).operations.map(({ name }) => name),
                ["workbooks.getWorkbookVersion"],
              ) &&
              found.parse(writes.structuredContent).operations.length === 0,
            `${JSON.stringify(search.structuredContent).length} chars for the ranked search`,
          );

          for (const { name, input, refusesOther } of cases) {
            begin(`Run ${name} ${JSON.stringify(input)} over ${revision}`);
            const path = await webPath(name, input);
            const call = { name: TOOL_REGISTRY.call_operation.name, arguments: { name, input } };
            for (const [who, client, researcher] of [
              ["owner", ownerMcp, owner],
              ["other", otherMcp, other],
            ] as const) {
              const [tool, web] = await Promise.all([
                client.callTool(call),
                rest(path, researcher.cookie),
              ]);
              const same =
                web.status === 200
                  ? tool.isError !== true &&
                    isDeepStrictEqual(tool.structuredContent, { result: web.body })
                  : tool.isError === true &&
                    isDeepStrictEqual(tool.content, [
                      {
                        type: "text",
                        text: z.object({ message: z.string() }).parse(web.body).message,
                      },
                    ]);
              const expected = who === "other" && refusesOther ? 403 : 200;
              check(
                `${name} answers the ${who} as REST does over ${revision}`,
                same && web.status === expected,
                `REST ${web.status}, ${JSON.stringify(web.body).length} bytes`,
              );
            }
            await expectStatus(
              `REST refuses the MCP token at ${path}`,
              () =>
                send(new URL(path, api), {
                  headers: { Authorization: authorization(owner.token) },
                }),
              401,
            );
          }
        });
      });

      begin(`Run reads across both backends over ${revision}`);
      const wire: ToolRequest[] = [];
      const answers = await withMcpClient(
        resource,
        owner.token,
        revision,
        async (client) => {
          const results: Awaited<ReturnType<Client["callTool"]>>[] = [];
          for (let index = 0; index < 4; index++) {
            results.push(
              await client.callTool({
                name: TOOL_REGISTRY.call_operation.name,
                arguments: { name: "workbooks.listWorkbookVersions", input: { id: workbook.id } },
              }),
            );
          }
          return results;
        },
        wire,
        second,
      );
      // Count only the tool calls: an older revision's initialisation POSTs alternate too.
      const calls = wire.filter(({ body }) => isToolCall(body));
      check(
        `call_operation works across alternating backend processes over ${revision}`,
        calls.length === answers.length &&
          answers.every(
            (answer) =>
              answer.isError !== true &&
              isDeepStrictEqual(answer.structuredContent, answers[0].structuredContent),
          ) &&
          calls.some(({ origin }) => origin === api.origin) &&
          calls.some(({ origin }) => origin === second.origin),
        `${calls.length} tool calls`,
      );
    }
  } finally {
    begin("Delete the private workbook");
    const deleted = await send(new URL(`/api/v1/workbooks/${workbook.id}`, api), {
      method: "DELETE",
      headers: { Cookie: owner.cookie },
    });
    check("Delete the private workbook", deleted.ok, String(deleted.status));
  }
}

function isToolCall(body: string) {
  try {
    return z.object({ method: z.literal("tools/call") }).safeParse(JSON.parse(body)).success;
  } catch {
    return false;
  }
}

function post(url: URL, headers: HeadersInit = {}) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Content-Type", "application/json");
  requestHeaders.set("Accept", "application/json, text/event-stream");
  requestHeaders.set("MCP-Protocol-Version", legacy);
  return send(url, { method: "POST", headers: requestHeaders, body: JSON.stringify(toolCall) });
}

function rawPost(resource: URL, body: string, token: string, firstDataEvent = false) {
  assertAllowedOrigin(resource);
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
          ...(firstDataEvent && {
            "MCP-Protocol-Version": legacy,
            Accept: "text/event-stream, application/json",
          }),
        },
        signal: AbortSignal.timeout(firstDataEvent ? 60_000 : 30_000),
      },
      (incoming) => {
        const status = incoming.statusCode ?? 0;
        lastStatus = status;
        if (
          !firstDataEvent ||
          status !== 200 ||
          !incoming.headers["content-type"]?.startsWith("text/event-stream")
        ) {
          resolve({ status });
          incoming.destroy();
          return;
        }

        let pendingFrame = "";
        incoming.setEncoding("utf8").on("data", (chunk: string) => {
          const frames = (pendingFrame + chunk).split(/\r?\n\r?\n/);
          pendingFrame = frames.pop() ?? "";
          if (frames.some((frame) => /^data:[ \t]*\S/m.test(frame))) {
            resolve({ status, firstEventMs: Math.round(performance.now() - start) });
            incoming.destroy();
          }
        });
        incoming.on("error", reject);
        incoming.on("end", () => resolve({ status }));
      },
    );
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

async function expectStatus(label: string, request: () => Promise<Response>, status: number) {
  begin(label);
  try {
    const answer = await request();
    await answer.body?.cancel();
    check(label, answer.status === status, String(answer.status));
  } catch (error) {
    throw error instanceof CheckFailure ? error : new CheckFailure();
  }
}

async function deleteLocalKey(web: URL, issuer: string, id: string, cookie: string) {
  begin("Delete the local API key");
  const deleted = await oauthPost(web, issuer, "/api-key/delete", { keyId: id }, cookie);
  if (!deleted.ok) throw new CheckFailure();
  z.object({ success: z.literal(true) }).parse(await deleted.json());

  const keyUrl = new URL(`${issuer}/api-key/get`);
  keyUrl.searchParams.set("id", id);
  await expectStatus(
    "The deleted API key cannot be found",
    () => send(keyUrl, { headers: { Cookie: cookie } }),
    404,
  );
}

async function checkDevEdge() {
  const resource = new URL("https://api.dev.openjii.org/mcp");
  allowedOrigins.add(resource.origin);
  const token = process.env.MCP_DEV_ACCESS_TOKEN;
  if (!token)
    throw new CheckFailure("Set MCP_DEV_ACCESS_TOKEN to a token from an approved dev app");

  await expectStatus(
    "The dev edge forwards the authentication challenge",
    () => post(resource),
    401,
  );
  for (const revision of [legacy, modern] as const) {
    await callWhoAmI(resource, token, revision);
    check(`The dev edge serves who_am_i over MCP ${revision}`, true);
  }
}

async function main() {
  if (process.argv.includes("--dev-edge")) {
    await checkDevEdge();
    return;
  }

  const api = readLocalAddress(
    "NEXT_PUBLIC_API_URL",
    process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020",
  );
  const web = readLocalAddress(
    "NEXT_PUBLIC_BASE_URL",
    process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000",
  );
  const resource = new URL("/mcp", api);
  if (process.argv.includes("--flag-off")) {
    begin("Check the disabled MCP route");
    const disabled = await post(resource);
    check(
      "Flag off refuses requests with plain text",
      disabled.status === 403 &&
        disabled.headers.get("Content-Type")?.split(";", 1)[0] === "text/plain" &&
        disabled.headers.get("WWW-Authenticate") === null &&
        (await disabled.text()) === "External agent access is currently disabled",
    );
    for (const suffix of ["/mcp", ""]) {
      await expectStatus(
        `Flag off hides resource metadata at suffix ${suffix || "/"}`,
        () => send(new URL(`/.well-known/oauth-protected-resource${suffix}`, api)),
        404,
      );
    }
    return;
  }

  const secondOrigin = process.env.MCP_SECOND_ORIGIN;
  if (!secondOrigin) throw new CheckFailure("MCP_SECOND_ORIGIN must name the second backend");
  const second = new URL("/mcp", readLocalAddress("MCP_SECOND_ORIGIN", secondOrigin));
  if (second.origin === resource.origin)
    throw new CheckFailure("MCP_SECOND_ORIGIN must be distinct");

  begin("Request the Bearer challenge");
  const challenge = await post(resource);
  const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(challenge);
  check(
    "No token receives the read-only Bearer challenge",
    challenge.status === 401 &&
      challenge.headers.get("WWW-Authenticate")?.startsWith("Bearer ") === true &&
      resourceMetadataUrl?.href ===
        new URL("/.well-known/oauth-protected-resource/mcp", api).href &&
      scope === MCP_SCOPES.read,
    String(challenge.status),
  );
  const challengeBody = await challenge.text();

  begin("Discover the authorization server");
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

  begin("Seed the local OAuth client");
  const { DATABASE_URL: databaseUrl, AUTH_SECRET: authSecret } = process.env;
  if (!databaseUrl || !authSecret)
    throw new CheckFailure("Set DATABASE_URL and AUTH_SECRET for the local backend");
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

    const connect = async (
      email: string,
      {
        omitScope = false,
        proof,
      }: { omitScope?: boolean; proof?: ReturnType<typeof createDpopProofSigner> } = {},
    ) => {
      begin(`Start OAuth authorization for ${email}`);
      const credentials = new CheckClientCredentials(clientId);
      const options = { serverUrl: resource, resourceMetadataUrl, scope, fetchFn: sendOAuth };
      if ((await auth(credentials, options)) !== "REDIRECT") throw new CheckFailure();
      if (!omitScope) {
        check(
          "SDK adds offline_access to the challenge scope",
          credentials.authorizationUrl?.searchParams.get("scope") === `${scope} offline_access`,
        );
      }
      const { code, iss, cookie } = await signInAndApprove(
        credentials,
        { api, web },
        issuer,
        email,
        databaseUrl,
        authSecret,
        omitScope,
      );
      begin(`Exchange the authorization code for ${email}`);
      let proofSent = false;
      const result = await auth(credentials, {
        ...options,
        authorizationCode: code,
        iss,
        fetchFn: async (input, init) => {
          const request = new Request(input, init);
          if (
            proof &&
            request.method === "POST" &&
            request.url === authorizationServerMetadata?.token_endpoint
          ) {
            request.headers.set("DPoP", proof(request.url));
            proofSent = true;
          }
          return sendOAuth(request);
        },
      });
      const tokens = credentials.tokens();
      check(
        `SDK exchanges the code and gets a refresh token for ${email}`,
        result === "AUTHORIZED" &&
          Boolean(tokens?.refresh_token) &&
          tokens !== undefined &&
          (!proof || (proofSent && tokens.token_type === "Bearer")),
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
    const proof = createDpopProofSigner();
    const owner = await connect(ownerEmail, { proof });
    const other = await connect(otherEmail, { omitScope: true });
    const token = owner.tokens.access_token;
    if (process.argv.includes("--operation-catalogue")) {
      await checkOperationCatalogue(
        resource,
        second,
        { cookie: owner.cookie, token },
        { cookie: other.cookie, token: other.tokens.access_token },
      );
      return;
    }
    begin("Refuse the DPoP authorization scheme at MCP");
    const refusedProof = await post(resource, {
      Authorization: `DPoP ${token}`,
      DPoP: proof(resource, token),
    });
    check(
      "DPoP authorization receives the same challenge as no credential",
      refusedProof.status === challenge.status &&
        refusedProof.headers.get("WWW-Authenticate") ===
          challenge.headers.get("WWW-Authenticate") &&
        (await refusedProof.text()) === challengeBody,
      String(refusedProof.status),
    );
    await expectStatus("Cookie alone", () => post(resource, { Cookie: owner.cookie }), 401);
    begin("Create the local API key");
    const apiKeyResponse = await oauthPost(
      web,
      issuer,
      "/api-key/create",
      { name: "Local MCP check" },
      owner.cookie,
    );
    if (!apiKeyResponse.ok) throw new CheckFailure();
    const { id, key } = z
      .object({ id: z.string(), key: z.string() })
      .parse(await apiKeyResponse.json());
    try {
      await expectStatus("API key alone", () => post(resource, { "x-api-key": key }), 401);
    } finally {
      await deleteLocalKey(web, issuer, id, owner.cookie);
    }
    const [header, payload, signature] = token.split(".");
    const tampered = `${header}.${payload}.${signature?.[0] === "A" ? "B" : "A"}${signature?.slice(1)}`;
    await expectStatus(
      "Tampered access token",
      () => post(resource, { Authorization: authorization(tampered) }),
      401,
    );

    for (const [path, status] of [
      ["/MCP", 404],
      ["/mcp/", 404],
      ["/mcp?x=1", 200],
    ] as const) {
      await expectStatus(
        path,
        () => post(new URL(path, api), { Authorization: authorization(token) }),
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
        () => post(resource, { Authorization: `${scheme} ${token}` }),
        status,
      );
    }

    const legacyWire: ToolRequest[] = [];
    const ownerAccount = await callWhoAmI(resource, token, legacy, legacyWire);
    check(
      `SDK negotiates ${legacy} and who_am_i returns the seed account`,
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
        otherAccount.organizations.length > 0,
    );

    await withMcpClient(resource, token, legacy, (client) =>
      checkExperimentTools(client, web, ownerEmail, true),
    );
    await withMcpClient(resource, other.tokens.access_token, modern, (client) =>
      checkExperimentTools(client, web, otherEmail, false),
    );

    begin("Send the stripped 2026 request");
    const strippedModern = await rawPost(resource, modernCall.body, token);
    check(
      "2026 request without the MCP and Accept headers",
      strippedModern.status === 400,
      String(strippedModern.status),
    );
    begin("Send the stripped 2025 request");
    const strippedLegacy = await rawPost(resource, JSON.stringify(toolCall), token);
    check(
      "2025 request without the MCP and Accept headers",
      strippedLegacy.status === 406,
      String(strippedLegacy.status),
    );
    begin("Read the first complete 2025 SSE data event");
    const legacyStream = await rawPost(resource, JSON.stringify(toolCall), token, true);
    check(
      "2025 SSE first data event arrives within 60 seconds",
      legacyStream.status === 200 &&
        legacyStream.firstEventMs !== undefined &&
        legacyStream.firstEventMs < 60_000,
      legacyStream.firstEventMs === undefined ? "no data event" : `${legacyStream.firstEventMs} ms`,
    );

    for (const revision of [legacy, modern] as const) {
      const wire: ToolRequest[] = [];
      const account = await callWhoAmI(resource, token, revision, wire, second);
      check(
        `One ${revision} client works across alternating backend processes`,
        account.user.id === ownerAccount.user.id &&
          wire.length >= 2 &&
          wire.every(({ origin }, index) => origin === (index % 2 === 0 ? api : second).origin),
        `${wire.length} POSTs`,
      );
    }

    begin("Refresh the OAuth grant");
    const refreshed = await auth(owner.credentials, owner.options);
    const renewed = owner.credentials.tokens();
    check(
      "SDK refreshes the grant and rotates the refresh token",
      refreshed === "AUTHORIZED" &&
        renewed?.refresh_token !== undefined &&
        renewed.refresh_token !== owner.tokens.refresh_token,
    );
    check(
      "The refreshed access token calls who_am_i",
      (await callWhoAmI(resource, renewed.access_token, modern)).user.id === ownerAccount.user.id,
    );

    begin("Find the seed account's app approval");
    const consents = await send(`${issuer}/oauth2/get-consents`, {
      headers: { Cookie: owner.cookie },
    });
    if (!consents.ok) throw new CheckFailure();
    const approval = z
      .array(z.object({ id: z.string(), clientId: z.string() }))
      .parse(await consents.json())
      .find((consent) => consent.clientId === clientId);
    if (!approval) throw new CheckFailure();

    begin("Disconnect the app");
    const disconnected = await oauthPost(
      web,
      issuer,
      "/oauth2/delete-consent",
      {
        id: approval.id,
      },
      owner.cookie,
    );
    check("The researcher disconnects the app", disconnected.ok, String(disconnected.status));
    await disconnected.body?.cancel();

    begin("Refresh after disconnection");
    const refusedRefresh = await send(`${issuer}/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: renewed.refresh_token,
      }),
    });
    check(
      "The disconnected app cannot refresh",
      refusedRefresh.status === 400 &&
        z.object({ error: z.literal("invalid_grant") }).safeParse(await refusedRefresh.json())
          .success,
      String(refusedRefresh.status),
    );

    const stillReadable = await callWhoAmI(resource, renewed.access_token, modern);
    check(
      "The disconnected app can read the account and organizations until its access token expires",
      stillReadable.user.id === ownerAccount.user.id &&
        stillReadable.organizations.length === ownerAccount.organizations.length,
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
  console.error(`FAIL ${(error instanceof CheckFailure ? error : new CheckFailure()).message}`);
  process.exitCode = 1;
}
