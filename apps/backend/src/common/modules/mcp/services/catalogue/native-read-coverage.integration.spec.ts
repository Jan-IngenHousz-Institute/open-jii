import { ForbiddenException } from "@nestjs/common";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { writeFileSync } from "node:fs";

import { ReadAgentExperimentDataUseCase } from "../../../../../experiments/application/use-cases/experiment-data/read-agent-experiment-data";
import { protocolEras, useMcpHarness } from "../../../../../test/mcp/mcp-harness";
import { readCoverage } from "../../../../../test/mcp/mcp-read-coverage";
import {
  basicReads,
  checkDotted,
  checkInventory,
  published,
} from "../../../../../test/mcp/published-coverage";
import type { PublishedRoute } from "../../../../../test/mcp/published-coverage";
import { MCP_READ_BINDINGS } from "../auth/mcp-tokens";
import { InternalOperationDispatch } from "../dispatch/internal-operation-dispatch";

const { app, tokenFor } = useMcpHarness();

// Keep policy diagnostics separate from the independent SDK comparison.
it("optionally reports native binding decisions to the test runner", () => {
  const filename = process.env.MCP_READ_COVERAGE;
  if (!filename) return;
  const bindings = app.module.get<ReadonlyMap<string, boolean>>(MCP_READ_BINDINGS);
  const operations = readCoverage(bindings);
  writeFileSync(filename, JSON.stringify({ operations }, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
});

// All ordinary paths use their published parameter names. Only special query
// inputs and reads that must bypass HTTP need examples.
function example({ name, path }: PublishedRoute) {
  const id = crypto.randomUUID();
  const table = { tableName: "measurements", page: 1, pageSize: 1 };
  switch (name) {
    case "experiments.getExperimentData":
      return { input: { id, ...table }, target: "query" };
    case "experiments.queryExperimentData":
      return { input: { params: { id }, body: table }, target: "query" };
    case "experiments.getExperimentTableColumns":
      return { input: { id, tableName: table.tableName }, target: "columns" };
    case "experiments.getDistinctColumnValues":
      return { input: { id, tableName: table.tableName, column: "id" }, target: "distinct" };
  }
  const input: Record<string, unknown> = {};
  const target = path.replace(/\{([^}]+)\}/g, (_, key: string) => {
    const value = key === "resourceType" ? "workbook" : crypto.randomUUID();
    input[key] = value;
    return value;
  });
  if (name === "search.globalSearch") input.query = "sample";
  if (name === "metrics.getScopedMetrics") input.scope = "mine";
  if (name === "metrics.getResourceMetrics") input.kind = "experiment";
  return { input, target };
}

it.each(protocolEras)(
  "compares basic %s discovery and both dispatch paths with published reads",
  async (era) => {
    const owner = await app.createTestUser();
    const client = await connectMcpClient(app.application, { era, token: await tokenFor(owner) });
    const reads = basicReads(published);
    const routes = new Set(reads.map((row) => row.name));
    const calls: string[] = [];
    // Stop after selection and argument validation, before invoking any provider.
    const stop = (target: string): never => {
      calls.push(target);
      throw new ForbiddenException();
    };
    const dispatch = app.module.get(InternalOperationDispatch);
    const data = app.module.get(ReadAgentExperimentDataUseCase);
    const spies = [
      vi.spyOn(dispatch, "get").mockImplementation((path) => stop(path.split("?")[0])),
      vi.spyOn(data, "query").mockImplementation(() => stop("query")),
      vi.spyOn(data, "columns").mockImplementation(() => stop("columns")),
      vi.spyOn(data, "distinct").mockImplementation(() => stop("distinct")),
    ];
    try {
      checkInventory(
        (await client.listTools()).tools.map((t) => t.name),
        reads,
      );
      for (const row of published) {
        const { name, wire } = row;
        const visible = routes.has(name);
        await checkDotted(client, name, visible);
        const { input, target } = example(row);
        const dotted = { name: "call_operation", arguments: { name, input } };
        const requests = visible ? [{ name: wire, arguments: input }, dotted] : [dotted];
        for (const request of requests) {
          const result = await client.callTool(request);
          const label = request.name + " → " + name;
          expect(calls.splice(0), label).toEqual(visible ? [target] : []);
          expect(result.isError, label).toBe(true);
        }
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
      await client.close();
    }
  },
  60_000,
);
