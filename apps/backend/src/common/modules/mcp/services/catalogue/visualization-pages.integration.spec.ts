import { connectMcpClient } from "@nestjs/mcp/testing";

import type { ListExperimentVisualizationsQuery } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { eq, experimentVisualizations } from "@repo/database";

import { protocolEras, useMcpHarness } from "../../../../../test/mcp/mcp-harness";
import { operationToolName } from "./operation-name";

const { app, tokenFor } = useMcpHarness();
const name = "experiments.listExperimentVisualizations";

it.each(protocolEras)("pages readable charts by family over %s MCP", async (era) => {
  const userId = await app.createTestUser();
  const {
    experiment: { id },
  } = await app.createExperiment({ userId, name: "Chart pages" });
  const base = {
    createdBy: userId,
    experimentId: id,
    chartType: "bar" as const,
    chartFamily: "basic" as const,
    config: {},
    dataConfig: {
      tableName: "readings",
      dataSources: [{ tableName: "readings", columnName: "intensity", role: "y" }],
    },
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()].sort().reverse();
  await app.database.insert(experimentVisualizations).values([
    { ...base, name: "Second", id: second },
    { ...base, name: "First", id: first },
    { ...base, name: "Broken", dataConfig: {}, createdAt: new Date("2026-01-02T00:00:00Z") },
    {
      ...base,
      name: "Other",
      chartFamily: "scientific",
      createdAt: new Date("2026-01-03T00:00:00Z"),
    },
  ]);
  const other = await app.createExperiment({ userId, name: "Separate charts" });
  const [unrelated] = await app.database
    .insert(experimentVisualizations)
    .values({
      ...base,
      experimentId: other.experiment.id,
      name: "Unrelated",
      createdAt: new Date("2026-01-05"),
    })
    .returning({ id: experimentVisualizations.id });
  const client = await connectMcpClient(app.application, { era, token: await tokenFor(userId) });
  try {
    const cases: [Partial<ListExperimentVisualizationsQuery>, string[]][] = [
      [{ limit: 1 }, ["Other"]],
      [{ chartFamily: "basic", limit: 1 }, ["First"]],
      [{ chartFamily: "basic", limit: 1, offset: 1 }, ["Second"]],
      [{ chartFamily: "basic", offset: 2 }, []],
      [{ chartFamily: "3d" }, []],
      [{ afterId: first, chartFamily: "basic" }, ["Second"]],
      [{ afterId: first, offset: 1 }, []],
      [{ afterId: unrelated.id }, []],
      [{ ids: [second, first, second, unrelated.id].join(",") }, ["First", "Second"]],
      [{ ids: first, chartFamily: "scientific" }, []],
      [{ ids: unrelated.id }, []],
    ];
    for (const [query, expected] of cases) {
      const input = { id, ...query };
      for (const request of [
        { name: operationToolName(name), arguments: input },
        { name: "call_operation", arguments: { name, input } },
      ]) {
        const response = await client.callTool(request);
        expect(response.isError).not.toBe(true);
        expect(response.structuredContent).toMatchObject({
          result: expected.map((chart) => ({ name: chart })),
        });
      }
    }
    await app.database.insert(experimentVisualizations).values(
      Array.from({ length: 101 }, (_, index) => ({
        ...base,
        name: "Older " + index,
        createdAt: new Date(Date.UTC(2025, 0, 1, 0, 0, index)),
      })),
    );
    const call = (query: Partial<ListExperimentVisualizationsQuery>) =>
      client.callTool({ name: operationToolName(name), arguments: { id, ...query } });
    expect((await call({})).structuredContent).toHaveProperty("result.length", 50);
    expect((await call({ limit: 100 })).structuredContent).toHaveProperty("result.length", 100);
    expect((await call({ offset: 100 })).structuredContent).toMatchObject({
      result: [{ name: "Older 3" }, { name: "Older 2" }, { name: "Older 1" }, { name: "Older 0" }],
    });
    await app.database
      .delete(experimentVisualizations)
      .where(eq(experimentVisualizations.id, first));
    const stale = await call({ afterId: first });
    expect(stale.isError).toBe(true);
    expect(JSON.stringify(stale.content)).toContain("Restart from the first page");
  } finally {
    await client.close();
  }
});
