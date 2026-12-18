import { connectMcpClient } from "@nestjs/mcp/testing";

import { FEATURE_FLAGS } from "@repo/analytics";
import type * as API from "@repo/api/contract";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";

import { ExperimentSummaryController } from "../../../../../test/mcp/experiment-summary.fixture";
import { startPostHogFlagReceiver } from "../../../../../test/posthog-flag-receiver";
import { TestHarness } from "../../../../../test/test-harness";

// Vitest shares its worker across files. Build a fresh application against the next API version.
vi.hoisted(() => vi.resetModules());
vi.mock("@repo/api/contract", async (importOriginal) => {
  const { contract } = await importOriginal<typeof API>();
  const { spectra } = await import("../../../../../test/mcp/experiment-summary.fixture");
  return {
    contract: { ...contract, spectra },
  };
});

const app = TestHarness.App;
let receiver: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;
let auth: typeof AuthServer.auth;

beforeAll(async () => {
  ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
  receiver = await startPostHogFlagReceiver(() => ({
    [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
  }));
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  vi.stubEnv("POSTHOG_HOST", receiver.origin);
  await app.setup({ controllers: [ExperimentSummaryController], useProductionBodyParser: true });
});
beforeEach(async () => app.beforeEach());
afterAll(async () => {
  await app.teardown();
  await receiver.close();
  vi.unstubAllEnvs();
  vi.doUnmock("@repo/api/contract");
  vi.resetModules();
});

async function connect(sub: string, era: "modern" | "legacy") {
  const { token } = await auth.api.signJWT({
    body: {
      payload: {
        sub,
        azp: "research",
        iss: mcpIssuer,
        aud: mcpResource,
        exp: Math.floor(Date.now() / 1000) + 90,
        scope: MCP_SCOPES.read,
      },
    },
  });
  return connectMcpClient(app.application, { token, era });
}

it.each(["modern", "legacy"] as const)(
  "discovers and runs a new guarded GET through %s MCP",
  async (era) => {
    const owner = await app.createTestUser({});
    const other = await app.createTestUser({});
    const {
      experiment: { id, name: title },
    } = await app.createExperiment({ name: "New trial", userId: owner, visibility: "private" });
    const client = await connect(owner, era);
    const outsider = await connect(other, era);
    const name = "spectra.previewSummary";
    try {
      const found = await client.callTool({ name: "find_operation", arguments: { query: name } });
      expect(JSON.stringify(found.structuredContent)).toContain("Read a trial title.");
      expect(found.structuredContent).toMatchObject({
        operations: [
          {
            name,
            inputSchema: {
              required: ["id"],
              properties: { page: { type: "integer" } },
            },
          },
        ],
      });
      const call = { name: "call_operation", arguments: { name, input: { id, page: 1 } } };
      expect((await client.callTool(call)).structuredContent).toEqual({ result: { title } });
      expect((await outsider.callTool(call)).isError).toBe(true);
      for (const unavailable of ["spectra.ordinary", "spectra.restricted", "spectra.unguarded"]) {
        const denied = await client.callTool({
          name: "find_operation",
          arguments: { query: unavailable },
        });
        expect(JSON.stringify(denied.structuredContent)).not.toContain(unavailable);
        expect(
          (
            await client.callTool({
              name: "call_operation",
              arguments: { name: unavailable, input: { id } },
            })
          ).isError,
        ).toBe(true);
      }
      const { tools } = await client.listTools();
      const names = tools
        .map((tool) => tool.name)
        .filter((key) => key.startsWith("spectra_"))
        .sort();
      expect(names).toEqual(["spectra_dictionary", "spectra_previewSummary", "spectra_runSummary"]);
      for (const key of names) {
        const direct = { name: key, arguments: { id, page: 1 } };
        expect((await client.callTool(direct)).structuredContent).toEqual({ result: { title } });
        expect((await outsider.callTool(direct)).isError).toBe(true);
      }
    } finally {
      await Promise.all([client.close(), outsider.close()]);
    }
  },
  30000,
);
