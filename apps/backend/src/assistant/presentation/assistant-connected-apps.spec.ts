import { getOpenAPIMeta } from "@orpc/openapi";
import { randomUUID } from "node:crypto";

import { contract } from "@repo/api/contract";
import { assistantPreferences } from "@repo/database";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { publishedOperations } from "../../common/modules/mcp/services/catalogue/published-api";
import { InternalOperationDispatch } from "../../common/modules/mcp/services/dispatch/internal-operation-dispatch";
import { protocolEras, useMcpHarness } from "../../test/mcp/mcp-harness";
import { checkDotted } from "../../test/mcp/published-coverage";
import { connectWriteClient } from "../../test/mcp/test-write-client";

const harness = useMcpHarness();
const { app } = harness;
const routes = Object.entries(contract.assistant);

// The cohort flag is on throughout, so only the connected-app rules can refuse.
beforeEach(() => {
  vi.spyOn(app.module.get(AnalyticsAdapter), "isFeatureFlagEnabled").mockResolvedValue(true);
});

it("publishes no assistant route", () => {
  const published = publishedOperations();
  expect(published.length).toBeGreaterThan(0);
  expect(
    published.filter(
      ({ name, path }) => name.startsWith("assistant.") || path.startsWith("/api/v1/assistant"),
    ),
  ).toEqual([]);
});

it.each(protocolEras)("offers no assistant route on /mcp with every scope over %s", async (era) => {
  const { client, close } = await connectWriteClient(harness, era);
  try {
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.filter(({ name }) => name.startsWith("assistant"))).toEqual([]);

    for (const [route] of routes) {
      const name = `assistant.${route}`;
      await checkDotted(client, name, false);
      const result = await client.callTool({
        name: "call_operation",
        arguments: { name, input: { id: randomUUID(), allowChanges: true } },
      });
      expect(result.isError, name).toBe(true);
    }
    expect(await app.database.select().from(assistantPreferences)).toEqual([]);
  } finally {
    await close();
  }
});

it.each(routes)("%s refuses an operation run for a connected app", async (_, procedure) => {
  const email = "assistant-app@example.com";
  const id = await app.createTestUser({ email });
  const { method = "", path = "" } = getOpenAPIMeta(procedure) ?? {};

  await expect(
    app.module.get(InternalOperationDispatch).execute(
      {
        method,
        path: path.replace("{id}", randomUUID()).replace("{turnId}", randomUUID()),
        ...(method === "GET" ? {} : { body: JSON.stringify({ allowChanges: true }) }),
      },
      { id, email, name: "Test User" },
      {},
      method === "GET" ? "read" : "write",
    ),
  ).rejects.toMatchObject({ status: 403 });
  expect(await app.database.select().from(assistantPreferences)).toEqual([]);
});
