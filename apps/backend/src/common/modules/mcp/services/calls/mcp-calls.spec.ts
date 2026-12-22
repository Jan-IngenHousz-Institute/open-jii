import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpServer, ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import { ConflictException, ForbiddenException, Logger } from "@nestjs/common";
import type { ModulesContainer } from "@nestjs/core";
import { MCP_MODULE_OPTIONS, McpRegistry } from "@nestjs/mcp";
import type { McpModuleOptions } from "@nestjs/mcp";
import { PinoLogger } from "nestjs-pino";
import nock from "nock";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import type { Socket } from "node:net";
import { Readable } from "node:stream";
import { format } from "node:util";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { getPostHogServerClient } from "@repo/analytics/server";
import { zWhoAmIOutput } from "@repo/api/domains/user/user.tools.schema";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { eq, workbooks } from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";
import type { ToolName } from "@repo/mcp/tool-registry";

import { CanAccessGuard } from "../../../../../authorization/can-access.guard";
import { McpCaller } from "../../../../../authorization/mcp-caller";
import { ExperimentDataSourceService } from "../../../../../experiments/application/services/experiment-data-source.service";
import { GetExperimentTablesUseCase } from "../../../../../experiments/application/use-cases/experiment-data/get-experiment-tables";
import { ExperimentRepository } from "../../../../../experiments/core/repositories/experiment.repository";
import { startPostHogFlagReceiver } from "../../../../../test/posthog-flag-receiver";
import { TestHarness } from "../../../../../test/test-harness";
import { AGENT_LOG_FIELDS, WITHHELD_MESSAGE } from "../../../../config/agent-log-fields";
import { agentLogClientId, runAsAgent } from "../../../../config/agent-requests";
import { assertFailure, success } from "../../../../utils/fp-utils";
import { privateRead } from "../../../../utils/private-read";
import { DatabricksAuthService } from "../../../databricks/services/auth/auth.service";
import { DatabricksSqlService } from "../../../databricks/services/sql/sql.service";
import { ServingStoreClientService } from "../../../serving-store/services/client/client.service";
import { BetterAuthTokenVerifier } from "../auth/better-auth-token.verifier";
import { MCP_PATH } from "../auth/mcp-routes";
import { OperationCatalogue } from "../catalogue/operation-catalogue";
import { InternalOperationDispatch } from "../dispatch/internal-operation-dispatch";
import { OPERATION_CANCELLED_STATUS } from "../dispatch/internal-operation-dispatch";
import { MCP_CALL_MESSAGE, UNKNOWN_TARGET } from "./call-log";
import { McpCalls, settle } from "./mcp-calls";

const app = TestHarness.App;
const agent = "https://agent.example.org/oauth-client.json";
const customClientId = String.raw`research%_\app`;
const REVISIONS = { legacy: "legacy", modern: { pin: "2026-07-28" } } as const;
type Revision = keyof typeof REVISIONS;

/** Every line the backend's pino wrote, as the deployed service writes it to CloudWatch. */
const written: string[] = [];
let recordsFail = false;
const sink = {
  write(line: string) {
    if (recordsFail && line.includes(`"msg":"${MCP_CALL_MESSAGE}"`)) {
      throw new Error("The log sink is down");
    }
    written.push(line);
  },
};
const lines = () => written.map((line) => JSON.parse(line) as Record<string, unknown>);
const mcpLines = () =>
  lines().filter((line) => (line.req as { url?: string } | undefined)?.url === MCP_PATH);

const RECORD_KEYS = new Set([
  "msg",
  "tool",
  "resource",
  "clientId",
  "userId",
  "outcome",
  "reason",
  "durationMs",
]);
const records = () =>
  lines()
    .filter((line) => line.msg === MCP_CALL_MESSAGE)
    .map((line) =>
      Object.fromEntries(Object.entries(line).filter(([key]) => RECORD_KEYS.has(key))),
    );

let auth: typeof AuthServer.auth;
let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;
let closeReceiver: (() => Promise<void>) | undefined;

beforeAll(async () => {
  ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
  postHog = await startPostHogFlagReceiver(() => ({
    [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
  }));
  closeReceiver = postHog.close;
  try {
    vi.stubEnv("POSTHOG_KEY", "phc_test");
    vi.stubEnv("POSTHOG_HOST", postHog.origin);
    // Only the deployed service sends PostHog anything, and these specs read what it would send.
    vi.stubEnv("NODE_ENV", "production");
    await app.setup({ useProductionBodyParser: true, logTo: sink });
  } catch (error) {
    try {
      await teardown();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "MCP spec setup and cleanup both failed");
    }
    throw error;
  }
});

beforeEach(async () => {
  await app.beforeEach();
  written.length = 0;
  postHog.sent.length = 0;
  postHog.flagRequests.length = 0;
  recordsFail = false;
});

afterAll(teardown);

async function teardown() {
  const close = closeReceiver;
  if (!close) return;
  closeReceiver = undefined;
  try {
    await app.teardown();
  } finally {
    vi.unstubAllEnvs();
    await close();
  }
}

async function tokenFor(sub: string, clientId = agent) {
  const { token } = await auth.api.signJWT({
    body: {
      payload: {
        sub,
        iss: mcpIssuer,
        aud: mcpResource,
        exp: Math.floor(Date.now() / 1000) + 60,
        azp: clientId,
        scope: MCP_SCOPES.read,
      },
    },
  });
  return token;
}

/** A client over HTTP, so calls pass the endpoint's middleware as an agent's do. */
async function connect(
  userId: string,
  revision: Revision,
  {
    clientId = agent,
    query = "",
    headers = {},
    fetch,
  }: {
    clientId?: string;
    query?: string;
    headers?: Record<string, string>;
    fetch?: typeof globalThis.fetch;
  } = {},
) {
  const transport = new StreamableHTTPClientTransport(
    new URL(`${MCP_PATH}${query}`, await app.application.getUrl()),
    {
      fetch,
      requestInit: {
        headers: { Authorization: `Bearer ${await tokenFor(userId, clientId)}`, ...headers },
      },
    },
  );
  const client = new Client(
    { name: "an-agent-naming-itself", version: "1.0" },
    { versionNegotiation: { mode: REVISIONS[revision] } },
  );
  await client.connect(transport);
  return client;
}

const postHogBatch = z.object({
  batch: z.array(z.object({ event: z.string(), properties: z.record(z.string(), z.unknown()) })),
});

async function exceptionProperties() {
  // The deployed client batches captures until a flush.
  await (getPostHogServerClient() as unknown as { flush(): Promise<void> } | null)?.flush();
  return postHog.sent
    .flatMap((body) => postHogBatch.safeParse(JSON.parse(body)).data?.batch ?? [])
    .filter(({ event }) => event === "$exception")
    .map(({ properties }) => properties);
}

/** A fetch over node:http whose sockets the test can cut, as a dropped connection does. */
function cuttableFetch() {
  const sockets = new Set<Socket>();
  const fetch = (url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const outgoing = httpRequest(
        url instanceof Request ? url.url : url,
        {
          method: init?.method ?? "GET",
          headers: Object.fromEntries(new Headers(init?.headers)),
        },
        (incoming) => {
          const status = incoming.statusCode ?? 500;
          const headers = new Headers();
          for (const [name, value] of Object.entries(incoming.headers)) {
            for (const item of [value ?? []].flat()) headers.append(name, item);
          }
          const empty = [101, 204, 205, 304].includes(status);
          resolve(
            new Response(empty ? null : (Readable.toWeb(incoming) as ReadableStream), {
              status,
              headers,
            }),
          );
        },
      );
      outgoing.on("socket", (socket) => sockets.add(socket));
      outgoing.on("error", reject);
      init?.signal?.addEventListener("abort", () => outgoing.destroy());
      if (typeof init?.body === "string") outgoing.write(init.body);
      outgoing.end();
    });
  return {
    fetch,
    cut: () => sockets.forEach((s) => s.destroy()),
  };
}

type Target = ToolName | typeof UNKNOWN_TARGET | { resource: string };

function record(
  target: Target,
  userId: string,
  outcome: "succeeded" | "refused" | "failed",
  reason?: string,
) {
  return {
    msg: MCP_CALL_MESSAGE,
    ...(typeof target === "string" ? { tool: target } : target),
    clientId: agent,
    userId,
    outcome,
    ...(reason && { reason }),
    durationMs: expect.any(Number) as number,
  };
}

/** What the agent would get, a refusal included. */
async function answer<T>(call: Promise<T>): Promise<unknown> {
  try {
    return await call;
  } catch (error) {
    return error instanceof Error ? { error: error.message } : error;
  }
}

type Unsafe = (
  query: string,
  params?: unknown[],
) => { values: () => Promise<unknown> } & PromiseLike<unknown>;

/** Makes every query whose bound parameters carry `term` fail in the driver, as a bad query does. */
function failQueriesBinding(term: string) {
  const client = (app.database as unknown as { $client: { unsafe: Unsafe } }).$client;
  const unsafe = client.unsafe.bind(client) as Unsafe;
  return vi.spyOn(client, "unsafe").mockImplementation((query, params) => {
    if (!JSON.stringify(params ?? []).includes(term)) return unsafe(query, params);
    const failure = Object.assign(new Error(`invalid input value for "${term}"`), {
      code: "XX000",
    });
    const rejected = () => Promise.reject(failure);
    return {
      values: rejected,
      then: (onFulfilled, onRejected) => rejected().then(onFulfilled, onRejected),
    };
  });
}

describe("settle", () => {
  it.each([
    ["an HTTP refusal", new ForbiddenException("No access"), "refused", "forbidden"],
    ["a stale revision", new ConflictException("Changed"), "refused", "conflict"],
    [
      "a refused address read",
      new ProtocolError(ProtocolErrorCode.InvalidParams, "You cannot read this macro", {
        uri: "openjii://macro/42",
        status: 403,
      }),
      "refused",
      "forbidden",
    ],
    [
      "invalid params carrying the refusal's status",
      new ProtocolError(ProtocolErrorCode.InvalidParams, "No access", { status: 403 }),
      "refused",
      "forbidden",
    ],
    [
      "an internal error carrying a refusal's status",
      new ProtocolError(ProtocolErrorCode.InternalError, "No access", { status: 401 }),
      "refused",
      "unauthorized",
    ],
    [
      "invalid params without a status",
      new ProtocolError(ProtocolErrorCode.InvalidParams, "Bad id"),
      "refused",
      "invalid_argument",
    ],
    [
      "an internal error without a status",
      new ProtocolError(ProtocolErrorCode.InternalError, "Down"),
      "failed",
      "error",
    ],
    ["an unexpected error", new Error("connection reset"), "failed", "error"],
  ])("settles %s from its status", (_, error, outcome, reason) => {
    expect(settle(error)).toEqual({ outcome, reason });
  });
});

describe("McpCalls at boot", () => {
  const registry = { tools: [], resources: [], resourceTemplates: [] } as unknown as McpRegistry;
  const catalogue = () =>
    new OperationCatalogue(new Map(), app.module.get(InternalOperationDispatch));
  const serving = (build: unknown) =>
    new Map([
      [
        "McpModule",
        {
          providers: new Map([
            ["factory", { metatype: { name: "McpServerFactory" }, instance: { create: build } }],
          ]),
        },
      ],
    ]) as unknown as ModulesContainer;

  it("stops the boot when the factory's create hook is no longer callable", async () => {
    await expect(
      new McpCalls(registry, serving(null), catalogue()).install(
        { grants: { require: vi.fn() }, catalogue: [], call: vi.fn() },
        vi.fn(),
      ),
    ).rejects.toThrow(/server factory has no create method; written for/);
  });

  it("refuses a projection provider added after the catalogue is ready", () => {
    const reads = catalogue();
    reads.initialize();
    expect(() => reads.registerProjection(vi.fn())).toThrow("already initialized");
  });

  it("registers generated basic reads before accepting requests", async () => {
    const server = new McpServer({ name: "probe", version: "0" });
    vi.spyOn(server, "registerTool").mockImplementation(() => {
      throw new Error("Cannot register generated definition");
    });
    const reads = app.module.get(OperationCatalogue).reads;
    await expect(
      new McpCalls(
        registry,
        serving(() => server),
        catalogue(),
      ).install({ grants: { require: vi.fn() }, catalogue: reads, call: vi.fn() }, vi.fn()),
    ).rejects.toThrow("Cannot register generated definition");
  });

  it("stops the boot when the SDK no longer exposes its tool validation hooks", async () => {
    const server = new McpServer({ name: "probe", version: "0" });
    Object.assign(server, { validateToolInput: undefined, validateToolOutput: false });
    await expect(
      new McpCalls(
        registry,
        serving(() => server),
        catalogue(),
      ).install({ grants: { require: vi.fn() }, catalogue: [], call: vi.fn() }, vi.fn()),
    ).rejects.toThrow(/has no validateToolInput, validateToolOutput; written for/);
  });

  it("refuses a projection provider added after the catalogue is ready", () => {
    const reads = catalogue();
    reads.initialize();
    expect(() => reads.registerProjection(vi.fn())).toThrow("already initialized");
  });

  it("registers generated basic reads before accepting requests", async () => {
    const server = new McpServer({ name: "probe", version: "0" });
    vi.spyOn(server, "registerTool").mockImplementation(() => {
      throw new Error("Cannot register generated definition");
    });
    const reads = app.module.get(OperationCatalogue).reads;
    await expect(
      new McpCalls(
        registry,
        serving(() => server),
        catalogue(),
      ).install({ grants: { require: vi.fn() }, catalogue: reads, call: vi.fn() }, vi.fn()),
    ).rejects.toThrow("Cannot register generated definition");
  });

  it("stops the boot when the SDK cannot list authorized tools", async () => {
    const build = () => new McpServer({ name: "probe", version: "0" });
    await expect(
      new McpCalls(registry, serving(build), catalogue()).install(
        { grants: { require: vi.fn() }, catalogue: [], call: vi.fn() },
        vi.fn(),
      ),
    ).rejects.toThrow(/has no tools\/list handler/);
  });
  it("stops the boot when a server the factory builds lacks a handler the record wraps", async () => {
    const withToolsOnly = () => {
      const server = new McpServer({ name: "probe", version: "0" });
      server.registerTool("probe", { description: "Probe" }, () => ({ content: [] }));
      return server;
    };
    await expect(
      new McpCalls(registry, serving(withToolsOnly), catalogue()).install(
        { grants: { require: vi.fn() }, catalogue: [], call: vi.fn() },
        vi.fn(),
      ),
    ).rejects.toThrow(
      "McpCalls: the MCP server has no resources/read handler; written for @modelcontextprotocol/server 2.4.0 under @nestjs/mcp 0.0.5",
    );
  });

  it("stops the boot when the server no longer exposes its dispatch table", async () => {
    const withoutTable = () =>
      Object.assign(new McpServer({ name: "probe", version: "0" }), { server: {} });
    await expect(
      new McpCalls(registry, serving(withoutTable), catalogue()).install(
        { grants: { require: vi.fn() }, catalogue: [], call: vi.fn() },
        vi.fn(),
      ),
    ).rejects.toThrow(/has no _getRequestHandler, _requestHandlers; written for/);
  });
});

describe("a log line written during an agent's request", () => {
  const sentinel = "agent-input-4b2e";
  const probe = new Logger("Probe");
  const asAgent = (log: () => void) => {
    runAsAgent({ token: "unused", clientId: agent, scopes: [] }, log);
    return lines();
  };

  it.each([
    ["an error", () => probe.error(new Error(sentinel))],
    ["an error under err", () => probe.error({ err: new Error(sentinel) })],
    ["an interpolated message", () => probe.warn(`found ${sentinel}`)],
    ["an interpolated object message", () => probe.warn({ msg: `found ${sentinel}` })],
    ["printf-style arguments", () => probe.log("found %s", sentinel)],
    ["printf-style arguments to pino", () => PinoLogger.root.info("found %s", sentinel)],
    ["a static Nest logger's last argument", () => Logger.log("found", sentinel)],
  ])("withholds the message of %s and still writes the line", (_, log) => {
    const written = asAgent(log);
    expect(written).toEqual([expect.objectContaining({ msg: WITHHELD_MESSAGE })]);
    expect(JSON.stringify(written)).not.toContain(sentinel);
  });

  it("withholds the message that throwOrpcError logs and keeps its failure code", () => {
    const error = new Error(sentinel);
    expect(
      asAgent(() => probe.error({ msg: error.message, errorCode: "REPOSITORY_ERROR" })),
    ).toEqual([expect.objectContaining({ msg: WITHHELD_MESSAGE, errorCode: "REPOSITORY_ERROR" })]);
    expect(written.join("")).not.toContain(sentinel);
  });

  it("keeps the level, context, class and failure code of an error", () => {
    const forged = Object.assign(new TypeError(sentinel), { code: sentinel });
    const coded = Object.assign(new TypeError(sentinel), { code: "REPOSITORY_ERROR" });

    expect(asAgent(() => [coded, forged].forEach((error) => probe.error(error)))).toEqual([
      expect.objectContaining({
        level: 50,
        context: "Probe",
        msg: WITHHELD_MESSAGE,
        errorName: "TypeError",
        errorCode: "REPOSITORY_ERROR",
      }),
      expect.not.objectContaining({ errorCode: expect.anything() as unknown }),
    ]);
    expect(written.join("")).not.toContain(sentinel);
  });

  it.each([
    ["an object", { query: sentinel }],
    ["an array", [sentinel]],
  ])("drops %s under an allowed key and still writes the line", (_, value) => {
    const written = asAgent(() => probe.log({ msg: MCP_CALL_MESSAGE, status: value, tool: value }));
    expect(written).toEqual([expect.objectContaining({ context: "Probe", msg: MCP_CALL_MESSAGE })]);
    expect(written[0]).not.toHaveProperty("status");
    expect(written[0]).not.toHaveProperty("tool");
    expect(JSON.stringify(written)).not.toContain(sentinel);
  });

  it.each([
    ["context", sentinel],
    ["tool", sentinel],
    ["resource", `openjii://experiment/${sentinel}`],
    ["operation", sentinel],
    ["experimentId", sentinel],
    ["source", sentinel],
    ["kind", sentinel],
    ["clientId", "https://other.example.org/oauth-client.json"],
    ["userId", "34a948d7-69ee-435e-81e1-12d13ec72bc5"],
    ["outcome", sentinel],
    ["reason", true],
    ["reason", sentinel],
    ["durationMs", -1],
    ["durationMs", 2.5],
    ["route", `/mcp?${sentinel}`],
    ["status", false],
    ["status", 600],
    ["errorCode", sentinel],
    ["errorName", sentinel],
    ["databaseCode", "LONGER"],
  ])("drops an invalid value under %s", (key, value) => {
    const written = asAgent(() => PinoLogger.root.info({ msg: MCP_CALL_MESSAGE, [key]: value }));
    expect(written).toEqual([expect.objectContaining({ msg: MCP_CALL_MESSAGE })]);
    expect(written[0]).not.toHaveProperty(key);
  });

  it("keeps the store failure category without the statement or driver error", async () => {
    const store = app.module.get(ServingStoreClientService);
    const result = await runAsAgent({ token: "unused", clientId: agent, scopes: [] }, () =>
      store.query("SELECT nonexistent_private_filter_column"),
    );
    assertFailure(result);
    expect(lines()).toContainEqual(
      expect.objectContaining({
        msg: "Serving store query failed",
        operation: "query",
        errorCode: "SERVING_STORE_QUERY_FAILED",
      }),
    );
    expect(written.join("")).not.toContain("nonexistent_private_filter_column");
  });

  it("drops what a child logger created during the request binds outside the allowed fields", () => {
    const written = asAgent(() =>
      PinoLogger.root.child({ extra: sentinel, tool: "search" }).info({ msg: MCP_CALL_MESSAGE }),
    );
    expect(written).toEqual([expect.objectContaining({ tool: "search", msg: MCP_CALL_MESSAGE })]);
    expect(JSON.stringify(written)).not.toContain(sentinel);
  });

  it("keeps what a child logger bound before the request", () => {
    const bound = PinoLogger.root.child({ deployment: "bound-before-the-request" });
    const written = asAgent(() => bound.info({ msg: MCP_CALL_MESSAGE }));
    expect(written).toEqual([
      expect.objectContaining({ deployment: "bound-before-the-request", msg: MCP_CALL_MESSAGE }),
    ]);
  });

  it("keeps a serialized MCP request on a child created during the request", () => {
    const req = { id: "1-5759e988-bd862e3fe1be46a994272793", method: "POST", url: MCP_PATH };
    const request = { ...req, url: `${req.url}?${sentinel}`, headers: { authorization: sentinel } };

    expect(
      asAgent(() => PinoLogger.root.child({ req: request }).info({ msg: MCP_CALL_MESSAGE })),
    ).toEqual([expect.objectContaining({ msg: MCP_CALL_MESSAGE, req })]);
  });

  it.each([
    sentinel,
    { id: sentinel, method: "POST", url: MCP_PATH },
    { id: "1-5759e988-bd862e3fe1be46a994272793", method: sentinel, url: MCP_PATH },
    { id: "1-5759e988-bd862e3fe1be46a994272793", method: "POST", url: `/${sentinel}` },
  ])("drops a request binding carrying input", (req) => {
    const written = asAgent(() => PinoLogger.root.child({ req }).info({ msg: MCP_CALL_MESSAGE }));
    expect(written).toEqual([expect.objectContaining({ msg: MCP_CALL_MESSAGE })]);
    expect(written[0]).not.toHaveProperty("req");
  });

  it("keeps a fixed message and leaves other requests' lines as they are", () => {
    probe.warn(`found ${sentinel}`);
    expect(
      asAgent(() => probe.log({ msg: "Repository operation failed", errorCode: "NOT_FOUND" })),
    ).toEqual([
      expect.objectContaining({ msg: `found ${sentinel}` }),
      expect.objectContaining({
        context: "Probe",
        msg: "Repository operation failed",
        errorCode: "NOT_FOUND",
      }),
    ]);
  });
});

describe("the record's boundary", () => {
  it("keeps a custom ID for authorization and withholds it without a valid digest", async () => {
    const verifier = app.module.get(BetterAuthTokenVerifier);
    const token = await tokenFor(await app.createTestUser(), customClientId);
    const caller = await verifier.verifyAccessToken(token);
    if (!caller) throw new Error("The signed token was rejected");
    expect(caller.clientId === customClientId).toBe(true);
    for (const logClientId of [undefined, customClientId, "client-short"]) {
      const partial = { ...caller, extra: { ...caller.extra, logClientId } };
      expect(agentLogClientId(partial) === undefined).toBe(true);
      runAsAgent(partial, () =>
        PinoLogger.root.info({ msg: MCP_CALL_MESSAGE, clientId: caller.clientId }),
      );
    }
    expect(records().length).toBe(3);
    expect(records().some((line) => "clientId" in line)).toBe(false);
  });

  it("writes no record, and no diagnostic naming either tool, for a 2026 call whose Mcp-Name does not match its body", async () => {
    const named = "header-named-tool-5c1a";
    const called = "body-named-tool-9e7d";
    const statuses: number[] = [];
    const client = await connect(await app.createTestUser(), "modern", {
      fetch: async (url: string | URL | Request, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        if (headers.get("mcp-method") === "tools/call") headers.set("mcp-name", named);
        const response = await globalThis.fetch(url, { ...init, headers });
        statuses.push(response.status);
        return response;
      },
    });
    try {
      await expect(client.callTool({ name: called, arguments: {} })).rejects.toThrow();
    } finally {
      await client.close();
    }

    expect(statuses.at(-1)).toBe(400);
    expect(records()).toEqual([]);
    expect(written.join("")).not.toContain(named);
    expect(written.join("")).not.toContain(called);
    // The SDK's rejection reaches @nestjs/mcp's debug line quoting both names; it stays, withheld.
    expect(lines()).toContainEqual(
      expect.objectContaining({ level: 20, context: "McpModule", msg: WITHHELD_MESSAGE }),
    );
  });
});

describe.each(Object.keys(REVISIONS) as Revision[])(
  "MCP call records over the %s revision",
  (revision) => {
    it.each(["list_experiment_tables", "read_experiment_rows"] as const)(
      "keeps account lookup and all access checks inside the %s deadline",
      async (name) => {
        const userId = await app.createTestUser();
        const {
          experiment: { id },
        } = await app.createExperiment({ name: "Trial", userId });
        const signals: (AbortSignal | undefined)[] = [];
        const caller = app.module.get(McpCaller);
        const resolve = caller.resolve.bind(caller) as McpCaller["resolve"];
        const lookup = vi.spyOn(caller, "resolve").mockImplementation((context) => {
          signals.push(privateRead.getStore());
          return resolve(context);
        });
        const access = app.module.get(CanAccessGuard);
        const decide = access.decide.bind(access) as CanAccessGuard["decide"];
        const check = vi.spyOn(CanAccessGuard.prototype, "decide").mockImplementation((...args) => {
          signals.push(privateRead.getStore());
          return decide(...args);
        });
        vi.spyOn(app.module.get(GetExperimentTablesUseCase), "execute").mockImplementation(() => {
          signals.push(privateRead.getStore());
          return Promise.resolve(success([]));
        });
        const client = await connect(userId, revision);
        try {
          await client.callTool({
            name,
            arguments: name === "list_experiment_tables" ? { id } : { id, tableName: "raw_data" },
          });
        } finally {
          await client.close();
        }
        expect(lookup).toHaveBeenCalledOnce();
        // A successful listing rechecks access before release. With no tables,
        // the row read stops at lookup and has no result to release.
        const checks = name === "list_experiment_tables" ? 2 : 1;
        const decision = [userId, { resource: "experiment", action: "read" }, id];
        expect(check.mock.calls).toEqual(checks === 2 ? [decision, decision] : [decision]);
        expect(signals[0]).toBeInstanceOf(AbortSignal);
        expect(signals).toHaveLength(2 + checks);
        for (const signal of signals) expect(signal).toBe(signals[0]);
      },
    );

    it.each(["before the handler", "during the read"] as const)(
      "records a data disconnect %s as cancellation without a server report",
      async (when) => {
        const userId = await app.createTestUser();
        const {
          experiment: { id },
        } = await app.createExperiment({ name: "Trial", userId });
        const connection = cuttableFetch();
        const client = await connect(userId, revision, { fetch: connection.fetch });
        const options = app.module.get<McpModuleOptions>(MCP_MODULE_OPTIONS);
        const previous = options.filter;
        const name =
          when === "before the handler" ? "list_experiment_tables" : "read_experiment_rows";
        const entry = app.module.get(McpRegistry).tools.find((tool) => tool.name === name);
        if (!entry) throw new Error("Missing experiment data tool");
        const handle = entry.handler;
        const lookup = vi.spyOn(app.module.get(McpCaller), "resolve");
        const tables = vi
          .spyOn(app.module.get(GetExperimentTablesUseCase), "execute")
          .mockResolvedValue(success([]));
        const disconnect = async (request?: Request) => {
          if (!request) throw new Error("Missing HTTP request");
          const closed = once(request.signal, "abort");
          connection.cut();
          await closed;
        };
        // A 2025 server dispatches after an HTTP disconnect during setup.
        if (when === "before the handler" && revision === "legacy") {
          options.filter = async (primitives, serving) => {
            await disconnect(serving.requestInfo);
            return previous?.(primitives, serving) ?? {};
          };
        }
        const handler = vi
          .spyOn(entry, "handler")
          .mockImplementationOnce(async (input, context) => {
            if (when === "during the read") {
              vi.spyOn(
                app.module.get(ExperimentDataSourceService),
                "sourceFor",
              ).mockImplementationOnce(async () => {
                await disconnect(context.requestInfo);
                return "warehouse";
              });
            } else if (revision === "modern") {
              await disconnect(context.requestInfo);
            }
            return handle(input, context);
          });
        try {
          void client
            .callTool({
              name,
              arguments: when === "before the handler" ? { id } : { id, tableName: "raw_data" },
            })
            .catch(() => undefined);
          await vi.waitFor(() => expect(handler.mock.settledResults[0]?.type).toBe("rejected"));
          expect(handler.mock.settledResults[0].value).toMatchObject({
            status: OPERATION_CANCELLED_STATUS,
          });
          expect(lookup).toHaveBeenCalledTimes(when === "before the handler" ? 0 : 1);
          expect(tables).not.toHaveBeenCalled();
          expect(records()).toEqual([record(name, userId, "refused", "cancelled")]);
          expect(lines().filter(({ msg }) => msg === "MCP request failed")).toEqual([]);
          expect(await exceptionProperties()).toEqual([]);
        } finally {
          options.filter = previous;
          await client.close().catch(() => undefined);
        }
      },
    );

    it("keeps the failed metadata lookup and its experiment ID without the warehouse statement or error", async () => {
      const userId = await app.createTestUser();
      const {
        experiment: { id },
      } = await app.createExperiment({ name: "Trial", userId });
      vi.spyOn(app.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
        "warehouse",
      );
      vi.spyOn(app.module.get(DatabricksAuthService), "getAccessToken").mockResolvedValue(
        success("synthetic-token"),
      );
      const warehouse = nock(`${process.env.DATABRICKS_HOST}`)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          status: {
            state: "FAILED",
            error: { message: "SELECT private_measurement", error_code: "INTERNAL_ERROR" },
          },
        });
      const client = await connect(userId, revision);
      const name = TOOL_REGISTRY.list_experiment_tables.name;
      try {
        await answer(client.callTool({ name, arguments: { id } }));
      } finally {
        await client.close();
      }
      expect(warehouse.isDone()).toBe(true);
      expect(records()).toEqual([record(name, userId, "failed", "error")]);
      expect(mcpLines()).toContainEqual(
        expect.objectContaining({
          msg: "Failed to get experiment table metadata",
          experimentId: id,
          operation: "getExperimentTables",
        }),
      );
      expect(mcpLines()).toContainEqual(
        expect.objectContaining({
          msg: "Warehouse statement failed",
          operation: "executeSqlQuery",
          kind: "STATEMENT_FAILED",
        }),
      );
      const sent = JSON.stringify([written, await exceptionProperties()]);
      expect(sent).not.toMatch(
        /private_measurement|experiment_table_metadata_view|synthetic-token/,
      );
    });

    it("writes one line per call or address read, with its outcome", async () => {
      const userId = await app.createTestUser();
      const owner = await app.createTestUser();
      const { experiment: hidden } = await app.createExperiment({ name: "Private", userId: owner });
      const { experiment: own } = await app.createExperiment({ name: "Own trial", userId });
      const protocol = await app.createProtocol({
        name: "Shared id",
        createdBy: owner,
        visibility: "private",
      });
      const workbook = await app.createWorkbook({
        name: "Shared id",
        createdBy: owner,
        visibility: "private",
      });
      await app.database
        .update(workbooks)
        .set({ id: protocol.id })
        .where(eq(workbooks.id, workbook.id));
      const missingId = crypto.randomUUID();
      const failing = "term-the-database-fails-on";
      failQueriesBinding(failing);
      vi.spyOn(zWhoAmIOutput, "parse").mockReturnValueOnce({ user: "not a user" } as never);
      const client = await connect(userId, revision);

      try {
        for (const [name, args] of [
          [TOOL_REGISTRY.who_am_i.name, {}],
          [TOOL_REGISTRY.who_am_i.name, {}],
          [TOOL_REGISTRY.list_experiments.name, {}],
          [TOOL_REGISTRY.fetch.name, { id: hidden.id }],
          [TOOL_REGISTRY.fetch.name, { id: missingId }],
          [TOOL_REGISTRY.fetch.name, { id: "not-an-id" }],
          [TOOL_REGISTRY.fetch.name, { id: protocol.id }],
          [TOOL_REGISTRY.fetch.name, { id: own.id, offset: 1 }],
          [TOOL_REGISTRY.fetch.name, { id: own.id, offset: 1, revision: "0000000000000000" }],
          [TOOL_REGISTRY.search.name, { query: "trial", userId: owner }],
          [TOOL_REGISTRY.search.name, { query: failing }],
          ["a_tool_that_does_not_exist", {}],
        ] as const) {
          await answer(client.callTool({ name, arguments: args }));
        }
        for (const uri of [
          `OPENJII://experiment/${own.id}`,
          `openjii://experiment/${hidden.id}`,
          `openjii://experiment/${missingId}`,
          "openjii://experiment/not-an-id",
          `openjii://something-else/${own.id}`,
        ]) {
          await answer(client.readResource({ uri }));
        }
      } finally {
        await client.close();
      }

      expect(records()).toEqual([
        record("who_am_i", userId, "failed", "invalid_result"),
        record("who_am_i", userId, "succeeded"),
        record("list_experiments", userId, "succeeded"),
        record("fetch", userId, "refused", "forbidden"),
        record("fetch", userId, "refused", "not_found"),
        record("fetch", userId, "refused", "invalid_argument"),
        record("fetch", userId, "refused", "forbidden"),
        record("fetch", userId, "refused", "invalid_argument"),
        record("fetch", userId, "refused", "conflict"),
        record("search", userId, "refused", "invalid_argument"),
        record("search", userId, "failed", "error"),
        record(UNKNOWN_TARGET, userId, "refused", "not_found"),
        record({ resource: "experiment" }, userId, "succeeded"),
        record({ resource: "experiment" }, userId, "refused", "forbidden"),
        record({ resource: "experiment" }, userId, "refused", "not_found"),
        record({ resource: "experiment" }, userId, "refused", "invalid_argument"),
        record({ resource: UNKNOWN_TARGET }, userId, "refused", "not_found"),
      ]);
      expect(JSON.stringify(records())).not.toContain("a_tool_that_does_not_exist");
    });

    it("lets the SDK answer even if the record's address matcher throws", async () => {
      const userId = await app.createTestUser();
      const { experiment } = await app.createExperiment({ name: "Own trial", userId });
      const calls: unknown = app.module.get(McpCalls);
      const { addresses } = calls as {
        addresses: { name: string; matches(uri: string): boolean }[];
      };
      const matcher = addresses.find(({ name }) => name === "experiment");
      if (!matcher) throw new Error("Missing experiment address matcher");
      const match = vi.spyOn(matcher, "matches").mockImplementation(() => {
        throw new Error("The record could not classify the address");
      });
      const client = await connect(userId, revision);
      try {
        const answer = await client.readResource({ uri: `openjii://experiment/${experiment.id}` });
        expect(answer.contents).toHaveLength(1);
        expect(match).toHaveBeenCalled();
        await expect(
          client.readResource({ uri: `openjii://unregistered/${experiment.id}` }),
        ).rejects.toThrow();
      } finally {
        await client.close();
        match.mockRestore();
      }

      expect(records()).toEqual([
        record({ resource: UNKNOWN_TARGET }, userId, "succeeded"),
        record({ resource: UNKNOWN_TARGET }, userId, "refused", "not_found"),
      ]);
    });

    it("names the researcher and agent of the verified token, whatever the agent says it is", async () => {
      const never = crypto.randomUUID();
      const client = await connect(never, revision);
      try {
        const result = await client.callTool({ name: TOOL_REGISTRY.who_am_i.name, arguments: {} });
        expect(result.isError).toBe(true);
      } finally {
        await client.close();
      }

      expect(records()).toEqual([record("who_am_i", never, "refused", "unauthorized")]);
      expect(JSON.stringify(lines())).not.toContain("an-agent-naming-itself");
    });

    it.each([
      {
        kind: "CIMD IDs with queries",
        first: `${agent}?tenant=client-query-first-d40c`,
        second: `${agent}?tenant=client-query-second-110a`,
        privatePart: "client-query-",
        pattern: /^cimd-[0-9a-f]{64}$/,
      },
      {
        kind: "pre-registered custom IDs",
        first: customClientId,
        second: String.raw`research%_\other`,
        privatePart: "research%_",
        pattern: /^client-[0-9a-f]{64}$/,
      },
      {
        kind: "UUIDs and generated client IDs",
        first: crypto.randomUUID(),
        second: "AbCd".repeat(8),
      },
    ])(
      "groups $kind by verified client in logs and PostHog",
      async ({ first, second, privatePart, pattern }) => {
        const userId = await app.createTestUser();
        const failing = "term-the-database-fails-on";
        failQueriesBinding(failing);

        for (const clientId of [first, second, first]) {
          const client = await connect(userId, revision, { clientId });
          try {
            const result = await client.callTool({ name: "search", arguments: { query: failing } });
            expect(result.isError).toBe(true);
          } finally {
            await client.close();
          }
        }

        const reports = await exceptionProperties();
        const calls = mcpLines().filter(({ msg }) => msg === MCP_CALL_MESSAGE);
        const ids = calls.map(({ clientId }) => clientId);
        expect(ids).toHaveLength(3);
        if (pattern) {
          const sent = [...written, ...postHog.sent, ...postHog.flagRequests].join("");
          expect(sent.includes(privatePart)).toBe(false);
          expect(ids[0]).toMatch(pattern);
          expect(ids[1]).toMatch(pattern);
        } else {
          expect(ids).toEqual([first, second, first]);
        }
        expect(ids[0]).not.toBe(ids[1]);
        expect(ids[2]).toBe(ids[0]);
        const failures = mcpLines().filter(({ msg }) => msg === "MCP request failed");
        for (const { req, clientId } of calls) {
          const { id } = z.object({ id: z.string() }).parse(req);
          expect(failures).toContainEqual(
            expect.objectContaining({ req, tool: "search", clientId }),
          );
          expect(reports).toContainEqual(
            expect.objectContaining({ request_id: id, tool: "search", clientId }),
          );
        }
      },
    );

    // A 2025 client cancels with a notification on its own request, which a stateless server serves
    // apart from the call, so that call ends as its handler does. A 2026 request is aborted.
    it("writes one line for a call the agent cancels, however its handler ends", async () => {
      const userId = await app.createTestUser();
      const experiments = app.module.get(ExperimentRepository);
      const findPage = experiments.findPage.bind(experiments) as ExperimentRepository["findPage"];
      let release = () => undefined as void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const reached = vi.spyOn(experiments, "findPage").mockImplementationOnce(async (...args) => {
        await held;
        return findPage(...args);
      });
      const client = await connect(userId, revision);
      const cancel = new AbortController();

      try {
        const call = client.callTool(
          { name: TOOL_REGISTRY.list_experiments.name, arguments: {} },
          { signal: cancel.signal },
        );
        await vi.waitFor(() => expect(reached).toHaveBeenCalled());
        cancel.abort();
        await expect(call).rejects.toThrow();
        release();
        await vi.waitFor(() => expect(records()).toHaveLength(1));
        await new Promise((resolve) => setTimeout(resolve, 100));
      } finally {
        release();
        await client.close();
      }

      expect(records()).toEqual([
        revision === "modern"
          ? record("list_experiments", userId, "refused", "cancelled")
          : record("list_experiments", userId, "succeeded"),
      ]);
    });

    it("writes a call cut off by a dropped connection as cancelled, with its request id", async () => {
      const userId = await app.createTestUser();
      const experiments = app.module.get(ExperimentRepository);
      const findPage = experiments.findPage.bind(experiments) as ExperimentRepository["findPage"];
      let release = () => undefined as void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const reached = vi.spyOn(experiments, "findPage").mockImplementationOnce(async (...args) => {
        await held;
        return findPage(...args);
      });
      const connection = cuttableFetch();
      const client = await connect(userId, revision, { fetch: connection.fetch });

      try {
        const call = client.callTool({ name: TOOL_REGISTRY.list_experiments.name, arguments: {} });
        await vi.waitFor(() => expect(reached).toHaveBeenCalled());
        // A 2025 client may reconnect and keep waiting, so the record is what is awaited.
        call.catch(() => undefined);
        connection.cut();
        await vi.waitFor(() => expect(records()).toHaveLength(1));
        release();
        await new Promise((resolve) => setTimeout(resolve, 100));
      } finally {
        release();
        await client.close().catch(() => undefined);
      }

      expect(records()).toEqual([record("list_experiments", userId, "refused", "cancelled")]);
      expect(lines().find(({ msg }) => msg === MCP_CALL_MESSAGE)?.req).toEqual({
        id: expect.any(String) as string,
        method: "POST",
        url: MCP_PATH,
      });
    });

    it("answers as it would when the record cannot be written", async () => {
      const userId = await app.createTestUser();
      const owner = await app.createTestUser();
      const { experiment: hidden } = await app.createExperiment({ name: "Private", userId: owner });
      const failing = "term-the-database-fails-on";
      failQueriesBinding(failing);
      const client = await connect(userId, revision);
      const calls = [
        { name: TOOL_REGISTRY.who_am_i.name, arguments: {} },
        { name: TOOL_REGISTRY.fetch.name, arguments: { id: hidden.id } },
        { name: TOOL_REGISTRY.search.name, arguments: { query: failing } },
      ];

      try {
        const answered: unknown[] = [];
        for (const call of calls) answered.push(await answer(client.callTool(call)));
        expect(records().map(({ outcome }) => outcome)).toEqual(["succeeded", "refused", "failed"]);

        recordsFail = true;
        const answeredWithoutRecords: unknown[] = [];
        for (const call of calls) answeredWithoutRecords.push(await answer(client.callTool(call)));
        expect(answeredWithoutRecords).toEqual(answered);
        expect(records()).toHaveLength(3);
      } finally {
        await client.close();
      }
    });

    it("logs the request under the endpoint's path and an id it can trust", async () => {
      const userId = await app.createTestUser();
      const urlSentinel = "sentinel-in-the-url-4c1a";
      const traceSentinel = "sentinel-in-the-trace-header-77e0";
      const traceRoot = "1-5759e988-bd862e3fe1be46a994272793";
      const token = await tokenFor(userId);

      for (const trace of [traceSentinel, `Root=${traceRoot};Parent=53995c3f42cd8ad8;Sampled=1`]) {
        const client = await connect(userId, revision, {
          query: `?query=${urlSentinel}`,
          headers: { "X-Amzn-Trace-Id": trace },
        });
        try {
          await client.callTool({ name: TOOL_REGISTRY.who_am_i.name, arguments: {} });
        } finally {
          await client.close();
        }
      }

      const requests = mcpLines().map(({ req }) => req as Record<string, unknown>);
      expect(requests.length).toBeGreaterThan(0);
      expect(new Set(requests.map(({ url }) => url))).toEqual(new Set([MCP_PATH]));
      expect(requests.map(({ id }) => id)).toContain(traceRoot);
      expect(Object.keys(requests[0] ?? {}).sort()).toEqual(["id", "method", "url"]);
      const all = written.join("");
      expect([urlSentinel, traceSentinel, token].filter((secret) => all.includes(secret))).toEqual(
        [],
      );
    });

    it("keeps what the agent sent and what it was answered out of the logs and error reports", async () => {
      const asked = "sentinel-asked-5d1e";
      const answered = "sentinel-answered-93ab";
      const userId = await app.createTestUser({ name: `Researcher ${answered}` });
      const owner = await app.createTestUser();
      const named = { name: `Item ${asked} ${answered}`, description: `Notes ${answered}` };
      const { experiment } = await app.createExperiment({ ...named, userId });
      const protocol = await app.createProtocol({ ...named, createdBy: userId });
      const macro = await app.createMacro({ ...named, createdBy: userId });
      const workbook = await app.createWorkbook({ ...named, createdBy: userId });
      const { experiment: hidden } = await app.createExperiment({ name: "Hidden", userId: owner });
      const missingId = crypto.randomUUID();
      const items = [
        ["experiment", experiment.id],
        ["protocol", protocol.id],
        ["macro", macro.id],
        ["workbook", workbook.id],
      ] as const;
      failQueriesBinding(asked);
      // What bypasses pino: the postgres driver's notices, the PostHog SDK, Better Auth's logger.
      const outside = [
        vi.spyOn(process.stdout, "write"),
        vi.spyOn(process.stderr, "write"),
        ...(["log", "info", "warn", "error", "debug"] as const).map((level) =>
          vi.spyOn(console, level),
        ),
      ];
      const client = await connect(userId, revision);

      const answers: unknown[] = [];
      try {
        type ToolCall = [string, Record<string, unknown>];
        const calls: ToolCall[] = [
          [TOOL_REGISTRY.search.name, { query: asked }],
          [TOOL_REGISTRY.who_am_i.name, {}],
          [TOOL_REGISTRY.list_experiments.name, { search: answered }],
          ...items.flatMap(([type, id]): ToolCall[] => [
            [TOOL_REGISTRY.fetch.name, { id }],
            [TOOL_REGISTRY.fetch.name, { id, type }],
          ]),
          [TOOL_REGISTRY.fetch.name, { id: hidden.id }],
          [TOOL_REGISTRY.fetch.name, { id: missingId }],
          [TOOL_REGISTRY.fetch.name, { id: hidden.id, type: "experiment" }],
          [TOOL_REGISTRY.fetch.name, { id: missingId, type: "experiment" }],
          [TOOL_REGISTRY.search.name, { query: asked, limit: asked }],
          [asked, { query: asked }],
        ];
        for (const [name, args] of calls) {
          answers.push(await answer(client.callTool({ name, arguments: args })));
        }
        for (const [type, id] of [...items, ["experiment", hidden.id], ["macro", missingId]]) {
          answers.push(await answer(client.readResource({ uri: `openjii://${type}/${id}` })));
        }
        answers.push(await answer(client.readResource({ uri: `openjii://${asked}/${asked}` })));
      } finally {
        await client.close();
      }
      const reports = await exceptionProperties();
      const failedSearch = mcpLines().find(
        ({ msg, tool, outcome }) =>
          msg === MCP_CALL_MESSAGE && tool === "search" && outcome === "failed",
      );
      const { id } = z.object({ id: z.string() }).parse(failedSearch?.req);
      expect(reports).toContainEqual(
        expect.objectContaining({ route: MCP_PATH, tool: "search", request_id: id }),
      );

      // The tools did answer with the sentinels, so their absence below means something.
      expect(JSON.stringify(answers)).toContain(answered);
      expect(records()).toHaveLength(24);
      for (const line of mcpLines()) {
        const extra = Object.keys(line).filter(
          (key) =>
            !AGENT_LOG_FIELDS.has(key) &&
            !["level", "time", "pid", "hostname", "name", "req"].includes(key),
        );
        expect(extra).toEqual([]);
      }

      const secrets = [asked, answered, hidden.id, missingId, ...items.map(([, id]) => id)];
      const printed = outside.flatMap((spy) =>
        spy.mock.calls.map((args) => format(...(args as unknown[]))),
      );
      const sent = [...written, ...postHog.sent, ...postHog.flagRequests, ...printed].join("\n");
      expect(postHog.flagRequests.length).toBeGreaterThan(0);
      expect(secrets.filter((secret) => sent.includes(secret))).toEqual([]);
    });
  },
);
