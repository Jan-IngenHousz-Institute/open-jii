import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import { ForbiddenException, Logger } from "@nestjs/common";
import type { LoggerService } from "@nestjs/common";

import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";
import type { ToolName } from "@repo/mcp/tool-registry";

import { ErrorReporterService } from "../common/modules/analytics/services/errors/error-reporter.service";
import { GlobalSearchUseCase } from "../search/application/use-cases/global-search/global-search";
import { startPostHogFlagReceiver } from "../test/posthog-flag-receiver";
import { TestHarness } from "../test/test-harness";
import { MCP_PATH } from "./mcp-availability.middleware";
import { MCP_CALL_MESSAGE, settle } from "./mcp-calls";

const app = TestHarness.App;
const agent = "agent-registered-for-the-token";

let auth: typeof AuthServer.auth;
let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;

/** Every argument Nest's loggers were handed while a test ran, as they were handed. */
const logged: unknown[][] = [];
const capture: LoggerService = Object.fromEntries(
  ["log", "error", "warn", "debug", "verbose", "fatal"].map((level) => [
    level,
    (...args: unknown[]) => void logged.push([level, ...args]),
  ]),
) as unknown as LoggerService;

function records() {
  return logged
    .map(([, message]) => message)
    .filter(
      (message): message is Record<string, unknown> =>
        typeof message === "object" &&
        message !== null &&
        "msg" in message &&
        message.msg === MCP_CALL_MESSAGE,
    );
}

beforeAll(async () => {
  ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
  postHog = await startPostHogFlagReceiver(() => ({
    [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
  }));
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  vi.stubEnv("POSTHOG_HOST", postHog.origin);
  await app.setup({ useProductionBodyParser: true });
  Logger.overrideLogger(capture);
});

beforeEach(async () => {
  await app.beforeEach();
  logged.length = 0;
});

afterAll(async () => {
  Logger.overrideLogger(false);
  await app.teardown();
  vi.unstubAllEnvs();
  await postHog.close();
});

async function tokenFor(sub: string) {
  const { token } = await auth.api.signJWT({
    body: {
      payload: {
        sub,
        iss: mcpIssuer,
        aud: mcpResource,
        exp: Math.floor(Date.now() / 1000) + 60,
        azp: agent,
        scope: MCP_SCOPES.read,
      },
    },
  });
  return token;
}

/** A client over HTTP, so calls pass the endpoint's middleware as an agent's do. */
async function connect(userId: string) {
  const transport = new StreamableHTTPClientTransport(
    new URL(MCP_PATH, await app.application.getUrl()),
    { requestInit: { headers: { Authorization: `Bearer ${await tokenFor(userId)}` } } },
  );
  const client = new Client({ name: "an-agent-naming-itself", version: "1.0" });
  await client.connect(transport);
  return client;
}

function record(
  target: ToolName | { resource: string },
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

/** Reads an address and keeps the answer, or the refusal an agent would see. */
async function read(client: Client, uri: string) {
  try {
    return await client.readResource({ uri });
  } catch (error) {
    return error;
  }
}

describe("settle", () => {
  it.each([
    ["an HTTP refusal", new ForbiddenException("No access"), "refused", "forbidden"],
    [
      "invalid params carrying the refusal's status",
      new ProtocolError(ProtocolErrorCode.InvalidParams, "No access", { status: 403 }),
      "refused",
      "forbidden",
    ],
    [
      "an internal error carrying a refusal's status",
      new ProtocolError(ProtocolErrorCode.InternalError, "No access", { status: 403 }),
      "refused",
      "forbidden",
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

describe("MCP call records", () => {
  it("writes one line per call with the outcome and only the allowed fields", async () => {
    const userId = await app.createTestUser();
    const owner = await app.createTestUser();
    const { experiment } = await app.createExperiment({ name: "Private trial", userId: owner });
    const { experiment: own } = await app.createExperiment({ name: "Own trial", userId });
    const missingId = crypto.randomUUID();
    const client = await connect(userId);
    vi.spyOn(app.module.get(GlobalSearchUseCase), "execute").mockRejectedValueOnce(
      new Error("connection reset"),
    );

    try {
      const calls: [ToolName, Record<string, unknown>][] = [
        [TOOL_REGISTRY.who_am_i.name, {}],
        [TOOL_REGISTRY.list_experiments.name, {}],
        [TOOL_REGISTRY.fetch.name, { id: experiment.id }],
        [TOOL_REGISTRY.fetch.name, { id: missingId }],
        [TOOL_REGISTRY.fetch.name, { id: "not-an-id" }],
        [TOOL_REGISTRY.search.name, { query: "trial", userId: owner }],
        [TOOL_REGISTRY.search.name, { query: "trial" }],
      ];
      for (const [name, args] of calls) {
        await client.callTool({ name, arguments: args });
      }
      await read(client, `openjii://experiment/${own.id}`);
      await read(client, `openjii://experiment/${experiment.id}`);
      await read(client, `openjii://experiment/${missingId}`);
    } finally {
      await client.close();
    }

    expect(records()).toEqual([
      record("who_am_i", userId, "succeeded"),
      record("list_experiments", userId, "succeeded"),
      record("fetch", userId, "refused", "forbidden"),
      record("fetch", userId, "refused", "not_found"),
      record("fetch", userId, "refused", "invalid_argument"),
      record("search", userId, "refused", "invalid_argument"),
      record("search", userId, "failed", "error"),
      record({ resource: "experiment" }, userId, "succeeded"),
      record({ resource: "experiment" }, userId, "refused", "forbidden"),
      record({ resource: "experiment" }, userId, "refused", "not_found"),
    ]);
  });

  it("names the researcher and agent of the verified token, whatever the agent says it is", async () => {
    const never = crypto.randomUUID();
    const client = await connect(never);
    try {
      const result = await client.callTool({ name: TOOL_REGISTRY.who_am_i.name, arguments: {} });
      expect(result.isError).toBe(true);
    } finally {
      await client.close();
    }

    expect(records()).toEqual([record("who_am_i", never, "refused", "unauthorized")]);
    expect(JSON.stringify(records())).not.toContain("an-agent-naming-itself");
  });

  it("keeps what the agent sent and what it was answered out of the logs and error reports", async () => {
    const asked = "sentinel-asked-5d1e";
    const answered = "sentinel-answered-93ab";
    const userId = await app.createTestUser({ name: `Researcher ${answered}` });
    const owner = await app.createTestUser();
    const { experiment } = await app.createExperiment({
      name: `Leaf trial ${asked} ${answered}`,
      description: `Notes ${answered}`,
      userId,
    });
    const { experiment: hidden } = await app.createExperiment({ name: "Hidden", userId: owner });
    const missingId = crypto.randomUUID();
    const client = await connect(userId);
    vi.spyOn(app.module.get(GlobalSearchUseCase), "execute").mockRejectedValueOnce(
      new Error(`Failed query: select 1\nparams: ${asked}`, { cause: new Error(asked) }),
    );
    // PostHog drops every event outside a deployed environment, so the reports are read here.
    const reports: unknown[] = [];
    vi.spyOn(app.module.get(ErrorReporterService), "report").mockImplementation(
      (error, properties) => {
        const { name, message, stack, cause } = error as Error;
        reports.push({ name, message, stack, cause: String(cause), properties });
      },
    );

    const answers: unknown[] = [];
    try {
      for (const [name, args] of [
        [TOOL_REGISTRY.search.name, { query: asked }],
        [TOOL_REGISTRY.who_am_i.name, {}],
        [TOOL_REGISTRY.search.name, { query: asked }],
        [TOOL_REGISTRY.list_experiments.name, { search: asked }],
        [TOOL_REGISTRY.fetch.name, { id: experiment.id }],
        [TOOL_REGISTRY.fetch.name, { id: hidden.id }],
        [TOOL_REGISTRY.fetch.name, { id: missingId }],
        [TOOL_REGISTRY.fetch.name, { id: hidden.id, type: "experiment" }],
        [TOOL_REGISTRY.fetch.name, { id: missingId, type: "experiment" }],
        [TOOL_REGISTRY.search.name, { query: asked, limit: asked }],
      ] as const) {
        answers.push(await client.callTool({ name, arguments: args }));
      }
      for (const id of [experiment.id, hidden.id, missingId]) {
        answers.push(await read(client, `openjii://experiment/${id}`));
      }
    } finally {
      await client.close();
    }

    // The tools did answer with the sentinels, so their absence below means something.
    expect(JSON.stringify(answers)).toContain(answered);
    expect(records()).toHaveLength(13);
    expect(reports).toHaveLength(1);

    const secrets = [asked, answered, experiment.id, hidden.id, missingId];
    const written = JSON.stringify([logged, reports]);
    expect(secrets.filter((secret) => written.includes(secret))).toEqual([]);
  });
});
