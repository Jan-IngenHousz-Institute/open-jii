import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  BadGatewayException,
  BadRequestException,
  GatewayTimeoutException,
  ForbiddenException,
} from "@nestjs/common";
import { MCP_MODULE_OPTIONS, McpRegistry } from "@nestjs/mcp";
import type { McpModuleOptions } from "@nestjs/mcp";
import { once } from "node:events";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { getPostHogServerClient } from "@repo/analytics/server";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { workbookVersions } from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { CanAccessGuard } from "../../../../../authorization/can-access.guard";
import { McpCaller } from "../../../../../authorization/mcp-caller";
import { ReadAgentExperimentDataUseCase } from "../../../../../experiments/application/use-cases/experiment-data/read-agent-experiment-data";
import { ProtocolRepository } from "../../../../../protocols/core/repositories/protocol.repository";
import { startPostHogFlagReceiver } from "../../../../../test/posthog-flag-receiver";
import { TestHarness } from "../../../../../test/test-harness";
import {
  AGENT_LOG_FIELDS,
  agentLogFields,
  WITHHELD_MESSAGE,
} from "../../../../config/agent-log-fields";
import { ErrorReporterService } from "../../../analytics/services/errors/error-reporter.service";
import { MCP_PATH } from "../auth/mcp-routes";
import { operationToolName } from "../catalogue/operation-name";
import {
  InternalOperationDispatch,
  OPERATION_CANCELLED_STATUS,
  ReportedOperationFailure,
} from "../dispatch/internal-operation-dispatch";
import { MCP_CALL_MESSAGE } from "./call-log";

const app = TestHarness.App;
const DISPATCH_HEADER = "x-openjii-operation-dispatch";
const BASE_KEYS = new Set(["level", "time", "pid", "hostname", "name"]);
const agent = "agent-running-catalogue-reads";
const REVISIONS = { legacy: "legacy", modern: { pin: "2026-07-28" } } as const;
type Revision = keyof typeof REVISIONS;

/** Every line the backend's pino wrote, as the deployed service writes it. */
const written: string[] = [];
const lines = () => written.map((line) => JSON.parse(line) as Record<string, unknown>);
const records = () => lines().filter((line) => line.msg === MCP_CALL_MESSAGE);
const postHogBatch = z.object({
  batch: z.array(z.object({ event: z.string(), properties: z.record(z.string(), z.unknown()) })),
});

async function exceptionProperties(id: string) {
  const client = getPostHogServerClient() as unknown as { flush(): Promise<void> };
  await client.flush();
  return postHog.sent
    .flatMap((body) => postHogBatch.safeParse(JSON.parse(body)).data?.batch ?? [])
    .filter(({ event, properties }) => event === "$exception" && properties.request_id === id)
    .map(({ properties }) => properties);
}

function reportsForCall() {
  const { id } = z.object({ id: z.string() }).parse(records()[0]?.req);
  return exceptionProperties(id);
}

async function reportForFailure(operation: string, status = 502) {
  const tool = TOOL_REGISTRY.call_operation.name;
  const calls = records();
  expect(calls).toEqual([
    expect.objectContaining({ tool, operation, outcome: "failed", reason: "error" }),
  ]);
  const { clientId, req } = calls[0];
  // The token names a custom client. Only the verifier's digest may leave the request.
  expect(clientId).toMatch(/^client-[0-9a-f]{64}$/);
  const { id } = z.object({ id: z.string() }).parse(req);
  expect(lines().filter(({ msg }) => msg === "MCP request failed")).toEqual([
    expect.objectContaining({
      tool,
      clientId,
      status,
      route: MCP_PATH,
      req: { id, method: "POST", url: MCP_PATH },
    }),
  ]);
  const reports = await exceptionProperties(id);
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({ tool, clientId });
  expect(JSON.stringify(reports[0])).not.toContain(agent);
  return reports[0];
}

it("keeps an enrolled name in records and GET bindings only", () => {
  const operation = "workbooks.listWorkbooks";
  const req = { id: crypto.randomUUID(), method: "GET", url: operation };
  expect(agentLogFields({ operation, req })).toEqual({ operation, req });

  for (const name of ["workbooks.exportWorkbooks", `${operation}?search=private`]) {
    expect(agentLogFields({ operation: name, req: { ...req, url: name } })).toEqual({});
  }
  expect(agentLogFields({ req: { ...req, method: "POST" } })).toEqual({});
});

let auth: typeof AuthServer.auth;
let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;

beforeAll(async () => {
  ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
  postHog = await startPostHogFlagReceiver(() => ({
    [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
  }));
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  vi.stubEnv("POSTHOG_HOST", postHog.origin);
  vi.stubEnv("NODE_ENV", "production");
  await app.setup({
    useProductionBodyParser: true,
    logTo: { write: (line: string) => void written.push(line) },
  });
});

beforeEach(async () => {
  await app.beforeEach();
  written.length = 0;
  postHog.sent.length = 0;
});

afterAll(async () => {
  try {
    await app.teardown();
  } finally {
    vi.unstubAllEnvs();
    await postHog.close();
  }
});

async function connect(userId: string, revision: Revision, connection?: AbortSignal) {
  const { token } = await auth.api.signJWT({
    body: {
      payload: {
        sub: userId,
        iss: mcpIssuer,
        aud: mcpResource,
        exp: Math.floor(Date.now() / 1000) + 60,
        azp: agent,
        scope: MCP_SCOPES.read,
      },
    },
  });
  const client = new Client(
    { name: "operation-records-spec", version: "1.0" },
    { versionNegotiation: { mode: REVISIONS[revision] } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(MCP_PATH, await app.application.getUrl()), {
      fetch: connection
        ? (input, init) =>
            fetch(input, {
              ...init,
              signal: init?.signal ? AbortSignal.any([init.signal, connection]) : connection,
            })
        : undefined,
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

describe.each(Object.keys(REVISIONS) as Revision[])(
  "call_operation records over %s",
  (revision) => {
    it("reports invalid stored workbook output without its validation details", async () => {
      const field = "sentinel-private-workbook-field-4cfd";
      const userId = await app.createTestUser();
      const workbook = await app.createWorkbook({ name: "Workbook", createdBy: userId });
      const versionId = crypto.randomUUID();
      await app.database.insert(workbookVersions).values({
        id: versionId,
        workbookId: workbook.id,
        createdBy: userId,
        version: 1,
        cells: [],
        entitySnapshots: { protocols: {}, macros: { [field]: { code: 123 } } },
      });

      const name = "workbooks.getWorkbookVersion";
      const client = await connect(userId, revision);
      try {
        const answer = await client.callTool({
          name: TOOL_REGISTRY.call_operation.name,
          arguments: { name, input: { id: workbook.id, versionId } },
        });
        expect(answer.isError).toBe(true);
        const report = await reportForFailure(name);
        expect(JSON.stringify(report)).not.toContain(field);
        expect(report).toMatchObject({
          operation: name,
          status: 500,
          errorName: "ORPCError",
          errorCode: "INTERNAL_SERVER_ERROR",
        });
        expect(JSON.stringify(report)).not.toMatch(/"(issues|cause|error_data)"/);

        const restRequestId = crypto.randomUUID();
        await app
          .get(`/api/v1/workbooks/${workbook.id}/versions/${versionId}`)
          .withAuth(userId)
          .set("x-amzn-trace-id", restRequestId)
          .expect(500);
        const restReports = await exceptionProperties(restRequestId);
        expect(
          restReports.some(({ issues }) => typeof issues === "string" && issues.includes(field)),
        ).toBe(true);
      } finally {
        await client.close();
      }
    });

    it("sanitizes an exception thrown before the bridged HTTP handler", async () => {
      const field = "sentinel-private-guard-error-ef24";
      const userId = await app.createTestUser();
      const workbook = await app.createWorkbook({ name: "Workbook", createdBy: userId });
      vi.spyOn(CanAccessGuard.prototype, "decide").mockRejectedValueOnce(
        new TypeError(field, { cause: new Error("sentinel-private-cause") }),
      );
      const name = "workbooks.listWorkbookVersions";
      const client = await connect(userId, revision);
      try {
        expect(
          (
            await client.callTool({
              name: TOOL_REGISTRY.call_operation.name,
              arguments: { name, input: { id: workbook.id } },
            })
          ).isError,
        ).toBe(true);
        const report = await reportForFailure(name);
        expect(report).toMatchObject({ operation: name, status: 500, errorName: "TypeError" });
        expect(JSON.stringify(report)).not.toContain("sentinel-private-");
      } finally {
        await client.close();
      }
    });

    it("reports the wrapper if capturing the inner failure threw", async () => {
      const userId = await app.createTestUser();
      const name = "workbooks.listWorkbookVersions";
      const postHogClient = getPostHogServerClient();
      if (!postHogClient) throw new Error("Missing PostHog test client");
      vi.spyOn(CanAccessGuard.prototype, "decide").mockRejectedValueOnce(new Error("guard failed"));
      vi.spyOn(postHogClient, "captureException").mockImplementationOnce(() => {
        throw new Error("capture failed");
      });
      const client = await connect(userId, revision);
      try {
        const answer = await client.callTool({
          name: TOOL_REGISTRY.call_operation.name,
          arguments: { name, input: { id: crypto.randomUUID() } },
        });
        expect(answer.isError).toBe(true);
        expect(await reportForFailure(name)).toMatchObject({ status: 502 });
      } finally {
        await client.close();
      }
    });

    describe.each(["direct", "compatibility"])("%s tool reports", (surface) => {
      const marker = "private-provider-diagnostic";
      it.each([
        ["bounded read", new BadGatewayException(marker), 502, true],
        ["timeout", new GatewayTimeoutException(marker), 504, true],
        ["already reported", new ReportedOperationFailure(marker), 502, false],
        ["refusal", new ForbiddenException(marker), 403, false],
        ["bad input", new BadRequestException(marker), 400, false],
      ] as const)(
        "sanitizes %s without duplicate reports",
        async (kind, error, status, shouldReport) => {
          const client = await connect(await app.createTestUser(), revision);
          const report = vi
            .spyOn(ErrorReporterService.prototype, "report")
            .mockImplementation(() => undefined);
          const bounded = kind === "bounded read";
          const name = bounded ? "experiments.getExperimentData" : "protocols.listProtocols";
          const input = bounded
            ? { id: crypto.randomUUID(), tableName: "private-table-marker", page: 1, pageSize: 1 }
            : {};
          const tool =
            surface === "direct" ? operationToolName(name) : TOOL_REGISTRY.call_operation.name;
          if (bounded)
            vi.spyOn(app.module.get(ReadAgentExperimentDataUseCase), "query").mockRejectedValueOnce(
              error,
            );
          else
            vi.spyOn(app.module.get(InternalOperationDispatch), "get").mockRejectedValueOnce(error);
          try {
            const answer = await client.callTool({
              name: tool,
              arguments: surface === "direct" ? input : { name, input },
            });
            expect(answer.isError).toBe(true);
            expect(report).toHaveBeenCalledTimes(shouldReport ? 1 : 0);
            const failures = lines().filter((line) => line.msg === "MCP request failed");
            expect(failures).toHaveLength(status >= 500 ? 1 : 0);
            if (shouldReport) {
              const [reported, details] = report.mock.calls[0];
              const { id } = z.object({ id: z.string() }).parse(records()[0]?.req);
              expect(reported).toMatchObject({ message: "MCP call failed" });
              expect(details).toMatchObject({ tool, status, route: MCP_PATH, request_id: id });
              expect(String((reported as Error).stack)).not.toContain(marker);
            }
            expect(JSON.stringify(answer)).not.toContain(marker);
            expect(JSON.stringify([report.mock.calls, written])).not.toMatch(
              /private-provider-diagnostic|private-table-marker/,
            );
          } finally {
            report.mockRestore();
            await client.close();
          }
        },
      );
    });

    const diagnostic = crypto.randomUUID();
    it.each([
      ["a timeout", new GatewayTimeoutException(diagnostic), 504],
      ["an unrelated gateway error", new BadGatewayException(diagnostic), 502],
      ["an unexpected dispatch error", new Error(diagnostic), 500],
    ] as const)("still reports %s once", async (_label, error, status) => {
      const userId = await app.createTestUser();
      const name = "protocols.listProtocols";
      vi.spyOn(app.module.get(InternalOperationDispatch), "get").mockRejectedValueOnce(error);
      const client = await connect(userId, revision);
      try {
        const answer = await client.callTool({
          name: TOOL_REGISTRY.call_operation.name,
          arguments: { name, input: {} },
        });
        expect(answer.isError).toBe(true);
        const report = await reportForFailure(name, status);
        expect(report.status).toBe(status);
        expect(JSON.stringify(report)).not.toContain(diagnostic);
      } finally {
        await client.close();
      }
    });

    it("names the enrolled read and settles its answer, its refusals and its failure", async () => {
      const userId = await app.createTestUser();
      const owner = await app.createTestUser();
      const hidden = await app.createWorkbook({
        name: "Someone else's workbook",
        createdBy: owner,
        visibility: "private",
      });
      const client = await connect(userId, revision);
      try {
        const run = (name: string, input: Record<string, unknown>) =>
          client.callTool({ name: TOOL_REGISTRY.call_operation.name, arguments: { name, input } });
        expect((await run("protocols.listProtocols", {})).isError).not.toBe(true);
        expect((await run("workbooks.listWorkbookVersions", { id: hidden.id })).isError).toBe(true);
        const missing = await run("workbooks.listWorkbookVersions", { id: crypto.randomUUID() });
        expect(missing.isError).toBe(true);
        // Postgres refuses a NUL byte in text, so the inner read fails with a server error.
        const broken = await run("protocols.listProtocols", { search: "sentinel\u0000search" });
        expect(broken.isError).toBe(true);
        expect((await run("protocols.listProtocols", { page: true })).isError).toBe(true);
        expect((await run("sentinel-not-a-read", {})).isError).toBe(true);
      } finally {
        await client.close();
      }

      expect(written.join("\n")).not.toContain("sentinel");

      const fields = ["tool", "operation", "outcome", "reason"] as const;
      expect(
        records().map((line) => Object.fromEntries(fields.map((key) => [key, line[key]]))),
      ).toEqual([
        ...[
          ["protocols.listProtocols", "succeeded", undefined],
          ["workbooks.listWorkbookVersions", "refused", "forbidden"],
          ["workbooks.listWorkbookVersions", "refused", "not_found"],
          ["protocols.listProtocols", "failed", "error"],
          ["protocols.listProtocols", "refused", "invalid_argument"],
          [undefined, "refused", "not_found"],
        ].map(([operation, outcome, reason]) => ({
          tool: TOOL_REGISTRY.call_operation.name,
          operation,
          outcome,
          reason,
        })),
      ]);
    });

    it.each(["before the handler", "during caller lookup"] as const)(
      "starts no GET when the HTTP connection closes %s",
      async (when) => {
        const userId = await app.createTestUser();
        const connection = new AbortController();
        const client = await connect(userId, revision, connection.signal);
        const options = app.module.get<McpModuleOptions>(MCP_MODULE_OPTIONS);
        const previous = options.filter;
        const entry = app.module
          .get(McpRegistry)
          .tools.find((tool) => tool.name === "call_operation");
        if (!entry) throw new Error("Missing call_operation");
        const handle = entry.handler;
        const caller = app.module.get(McpCaller);
        const resolve = caller.resolve.bind(caller) as McpCaller["resolve"];
        const lookup = vi.spyOn(caller, "resolve");
        const get = vi.spyOn(app.module.get(InternalOperationDispatch), "get");
        const disconnect = async (request?: Request) => {
          if (!request) throw new Error("Missing HTTP request");
          const closed = once(request.signal, "abort");
          connection.abort();
          await closed;
        };
        // A 2025 server still dispatches after a disconnect during setup. A 2026 server
        // stops before dispatch in that case, so close just as the SDK hands the call to Nest.
        if (when === "before the handler" && revision === "legacy") {
          options.filter = async (primitives, serving) => {
            await disconnect(serving.requestInfo);
            return previous?.(primitives, serving) ?? {};
          };
        }
        const handler = vi
          .spyOn(entry, "handler")
          .mockImplementationOnce(async (input, context) => {
            if (when === "during caller lookup") {
              lookup.mockImplementationOnce(async (ctx) => {
                const principal = await resolve(ctx);
                await disconnect(context.requestInfo);
                return principal;
              });
            } else if (revision === "modern") {
              await disconnect(context.requestInfo);
            }
            return handle(input, context);
          });
        try {
          void client
            .callTool({
              name: entry.name,
              arguments: { name: "protocols.listProtocols", input: {} },
            })
            .catch(() => undefined);
          await vi.waitFor(() => expect(handler.mock.settledResults[0]?.type).toBe("rejected"));
          expect(get.mock.calls.length).toBe(0);
          expect(lookup.mock.calls.length).toBe(when === "before the handler" ? 0 : 1);
          expect(handler.mock.settledResults[0].value).toMatchObject({
            status: OPERATION_CANCELLED_STATUS,
          });
          expect(records()).toEqual([
            expect.objectContaining({
              tool: entry.name,
              userId,
              operation: "protocols.listProtocols",
              outcome: "refused",
              reason: "cancelled",
            }),
          ]);
          expect(lines().filter(({ msg }) => msg === "MCP request failed")).toEqual([]);
          expect(await reportsForCall()).toEqual([]);
        } finally {
          options.filter = previous;
          await client.close().catch(() => undefined);
        }
      },
    );

    // A 2025 client cancels with a notification that a stateless server serves apart from the call,
    // so that call ends as its read does. A 2026 request is aborted.
    it.each([
      ["client cancellation", false],
      ["connection drop", false],
      ["client cancellation", true],
      ["connection drop", true],
    ] as const)(
      "records a %s without reporting a server failure (native tool %s)",
      async (kind, direct) => {
        const userId = await app.createTestUser();
        const protocols = app.module.get(ProtocolRepository);
        const findAll = protocols.findAll.bind(protocols) as ProtocolRepository["findAll"];
        let release = () => undefined as void;
        const held = new Promise<void>((resolve) => (release = resolve));
        const reached = vi.spyOn(protocols, "findAll").mockImplementationOnce(async (...args) => {
          await held;
          return findAll(...args);
        });
        const connection = new AbortController();
        const client = await connect(userId, revision, connection.signal);
        const cancel = new AbortController();
        const serverCancelled = revision === "modern" || kind === "connection drop";
        try {
          const call = client.callTool(
            direct
              ? { name: "protocols_listProtocols", arguments: {} }
              : {
                  name: TOOL_REGISTRY.call_operation.name,
                  arguments: { name: "protocols.listProtocols", input: {} },
                },
            { signal: cancel.signal },
          );
          await vi.waitFor(() => expect(reached).toHaveBeenCalled());
          if (kind === "connection drop") {
            void call.catch(() => undefined);
            connection.abort();
          } else {
            cancel.abort();
            await expect(call).rejects.toThrow();
          }
          if (serverCancelled) {
            await vi.waitFor(() => expect(records()).toHaveLength(1));
          }
          release();
          await vi.waitFor(() => expect(records()).toHaveLength(1));
          await new Promise((resolve) => setTimeout(resolve, 100));
        } finally {
          release();
          await client.close().catch(() => undefined);
        }

        expect(records()).toEqual([
          expect.objectContaining({
            tool: direct ? "protocols_listProtocols" : TOOL_REGISTRY.call_operation.name,
            operation: "protocols.listProtocols",
            userId,
            ...(serverCancelled
              ? { outcome: "refused", reason: "cancelled" }
              : { outcome: "succeeded" }),
          }),
        ]);
        expect(lines().filter(({ msg }) => msg === "MCP request failed")).toEqual([]);
        expect(await reportsForCall()).toEqual([]);
      },
    );

    it("links each read's safe lines to its call record", async () => {
      const searched = "sentinel-searched-6c1f";
      const userId = await app.createTestUser();
      const owner = await app.createTestUser();
      const own = await app.createWorkbook({
        name: "Own",
        createdBy: userId,
        visibility: "private",
      });
      const hidden = await app.createWorkbook({
        name: "Hidden",
        createdBy: owner,
        visibility: "private",
      });
      const versionId = crypto.randomUUID();
      const client = await connect(userId, revision);
      const requestIds = new Set<string>();
      try {
        const run = async (
          name: string,
          input: Record<string, unknown>,
          isError: boolean,
          ...messages: string[]
        ) => {
          const before = written.length;
          const answer = await client.callTool({
            name: TOOL_REGISTRY.call_operation.name,
            arguments: { name, input },
          });
          expect(answer.isError ?? false).toBe(isError);
          const logged = lines().slice(before);
          const outer = logged.filter(({ msg }) => msg === MCP_CALL_MESSAGE);
          expect(outer).toHaveLength(1);
          expect(outer[0]).toMatchObject({
            operation: name,
            req: { id: expect.any(String) as string, method: "POST", url: MCP_PATH },
          });
          const { id } = outer[0].req as { id: string };
          expect(requestIds.has(id)).toBe(false);
          requestIds.add(id);

          const inner = logged.filter(
            ({ req }) => (req as { method?: string } | undefined)?.method === "GET",
          );
          expect(inner.map(({ msg }) => msg)).toEqual(expect.arrayContaining(messages));
          for (const line of inner) {
            expect(line.req).toEqual({ id, method: "GET", url: name });
            for (const [key, value] of Object.entries(line)) {
              if (key === "req" || BASE_KEYS.has(key)) continue;
              expect(AGENT_LOG_FIELDS.has(key), key).toBe(true);
              expect(["string", "number", "boolean"], key).toContain(typeof value);
            }
          }
        };
        await run("workbooks.listWorkbooks", { search: searched }, false, "Listing workbooks");
        await run(
          "workbooks.listWorkbookVersions",
          { id: own.id },
          false,
          "Listing workbook versions",
        );
        await run("workbooks.listWorkbookVersions", { id: hidden.id }, true, "Access denied");
        await run(
          "workbooks.getWorkbookVersion",
          { id: own.id, versionId },
          true,
          "Workbook version not found in workbook",
          WITHHELD_MESSAGE,
        );
        await run(
          "protocols.listProtocols",
          { search: `${searched}\u0000` },
          true,
          "Repository operation failed",
        );
      } finally {
        await client.close();
      }

      const all = written.join("\n");
      expect(
        [searched, own.id, hidden.id, versionId, DISPATCH_HEADER].filter((secret) =>
          all.includes(secret),
        ),
      ).toEqual([]);
      // A dispatch value is 32 random bytes in base64url, 43 characters no line otherwise holds.
      expect(all).not.toMatch(/(?<![\w-])[\w-]{43}(?![\w-])/);
    });
  },
);
