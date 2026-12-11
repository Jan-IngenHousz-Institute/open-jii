import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import {
  AGENT_LOG_FIELDS,
  agentLogFields,
  WITHHELD_MESSAGE,
} from "../common/config/agent-log-fields";
import { ProtocolRepository } from "../protocols/core/repositories/protocol.repository";
import { startPostHogFlagReceiver } from "../test/posthog-flag-receiver";
import { TestHarness } from "../test/test-harness";
import { MCP_PATH } from "./mcp-availability.middleware";
import { MCP_CALL_MESSAGE } from "./mcp-calls";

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
  await app.setup({
    useProductionBodyParser: true,
    logTo: { write: (line: string) => void written.push(line) },
  });
});

beforeEach(async () => {
  await app.beforeEach();
  written.length = 0;
});

afterAll(async () => {
  await app.teardown();
  vi.unstubAllEnvs();
  await postHog.close();
});

async function connect(userId: string, revision: Revision) {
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
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

describe.each(Object.keys(REVISIONS) as Revision[])(
  "call_operation records over %s",
  (revision) => {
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

    // A 2025 client cancels with a notification that a stateless server serves apart from the call,
    // so that call ends as its read does. A 2026 request is aborted.
    it("names the enrolled read of a call the agent cancels", async () => {
      const userId = await app.createTestUser();
      const protocols = app.module.get(ProtocolRepository);
      const findAll = protocols.findAll.bind(protocols) as ProtocolRepository["findAll"];
      let release = () => undefined as void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const reached = vi.spyOn(protocols, "findAll").mockImplementationOnce(async (...args) => {
        await held;
        return findAll(...args);
      });
      const client = await connect(userId, revision);
      const cancel = new AbortController();
      try {
        const call = client.callTool(
          {
            name: TOOL_REGISTRY.call_operation.name,
            arguments: { name: "protocols.listProtocols", input: {} },
          },
          { signal: cancel.signal },
        );
        await vi.waitFor(() => expect(reached).toHaveBeenCalled());
        cancel.abort();
        await expect(call).rejects.toThrow();
        if (revision === "modern") {
          await vi.waitFor(() => expect(records()).toHaveLength(1));
        }
        release();
        await vi.waitFor(() => expect(records()).toHaveLength(1));
        await new Promise((resolve) => setTimeout(resolve, 100));
      } finally {
        release();
        await client.close();
      }

      expect(records()).toEqual([
        expect.objectContaining({
          tool: TOOL_REGISTRY.call_operation.name,
          operation: "protocols.listProtocols",
          userId,
          ...(revision === "modern"
            ? { outcome: "refused", reason: "cancelled" }
            : { outcome: "succeeded" }),
        }),
      ]);
    });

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
