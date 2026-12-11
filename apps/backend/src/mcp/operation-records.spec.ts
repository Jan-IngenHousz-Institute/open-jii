import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { AGENT_LOG_FIELDS } from "../common/config/backend-logger";
import { startPostHogFlagReceiver } from "../test/posthog-flag-receiver";
import { TestHarness } from "../test/test-harness";
import { MCP_PATH } from "./mcp-availability.middleware";
import { MCP_CALL_MESSAGE } from "./mcp-calls";
import { ENROLLED_OPERATIONS } from "./operation-catalogue";

const app = TestHarness.App;
const DISPATCH_HEADER = "x-openjii-operation-dispatch";
const BASE_KEYS = new Set(["level", "time", "pid", "hostname", "name", "req"]);
const agent = "agent-running-catalogue-reads";
const REVISIONS = { legacy: "legacy", modern: { pin: "2026-07-28" } } as const;
type Revision = keyof typeof REVISIONS;

/** Every line the backend's pino wrote, as the deployed service writes it. */
const written: string[] = [];
const lines = () => written.map((line) => JSON.parse(line) as Record<string, unknown>);
const records = () => lines().filter((line) => line.msg === MCP_CALL_MESSAGE);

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

    it("writes the read's lines under the agent policy, named by the read alone", async () => {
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
      const client = await connect(userId, revision);
      try {
        const run = (name: string, input: Record<string, unknown>) =>
          client.callTool({ name: TOOL_REGISTRY.call_operation.name, arguments: { name, input } });
        expect((await run("protocols.listProtocols", { search: searched })).isError).not.toBe(true);
        expect((await run("workbooks.listWorkbookVersions", { id: own.id })).isError).not.toBe(
          true,
        );
        expect((await run("workbooks.listWorkbookVersions", { id: hidden.id })).isError).toBe(true);
        const broken = await run("protocols.listProtocols", { search: `${searched}\u0000` });
        expect(broken.isError).toBe(true);
      } finally {
        await client.close();
      }

      const all = written.join("\n");
      expect(
        [searched, own.id, hidden.id, DISPATCH_HEADER].filter((secret) => all.includes(secret)),
      ).toEqual([]);
      // A dispatch value is 32 random bytes in base64url, 43 characters no line otherwise holds.
      expect(all).not.toMatch(/(?<![\w-])[\w-]{43}(?![\w-])/);

      const names = new Set(ENROLLED_OPERATIONS.map(({ name }) => name));
      const inner = lines().filter((line) => {
        const url = (line.req as { url?: string } | undefined)?.url;
        return url !== undefined && url !== MCP_PATH;
      });
      expect(inner.length).toBeGreaterThan(0);
      for (const line of inner) {
        expect(names).toContain((line.req as { url: string }).url);
        expect(Object.keys(line.req as object).sort()).toEqual(["id", "method", "url"]);
        const extra = Object.keys(line).filter(
          (key) => !AGENT_LOG_FIELDS.has(key) && !BASE_KEYS.has(key),
        );
        expect(extra).toEqual([]);
      }
    });
  },
);
