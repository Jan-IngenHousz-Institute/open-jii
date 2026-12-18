import type { Client } from "@modelcontextprotocol/client";
import { readFileSync } from "node:fs";
import { z } from "zod";

import { TOOL_NAMES } from "@repo/mcp/tool-registry";

// The checked-in public API is the independent side of this comparison. In particular,
// deriving either the IDs or the exceptions from the running catalogue masks regressions.
const route = z.object({
  operationId: z.string().min(1),
  responses: z.record(
    z.string(),
    z.object({ content: z.record(z.string(), z.unknown()).optional() }),
  ),
});
const paths = z
  .object({ paths: z.record(z.string(), z.record(z.string(), z.unknown())) })
  .parse(
    JSON.parse(readFileSync(new URL("../../../../docs/openapi.json", import.meta.url), "utf8")),
  ).paths;

export const published = Object.entries(paths).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([method]) => /^(get|post|patch|put|delete|head|options|trace)$/.test(method))
    .map(([method, raw]) => {
      const { operationId: name, responses } = route.parse(raw);
      const stream = Object.values(responses).some(
        (response) => response.content?.["text/event-stream"],
      );
      const read =
        method === "get" || (method === "post" && name === "experiments.queryExperimentData");
      return { name, method, path, read, stream, wire: name.replaceAll(".", "_") };
    }),
);

export type PublishedRoute = (typeof published)[number];

// Only the basic grant has a reviewed inventory. Publishing an endpoint does not extend it.
const reviewedBasicReads = [
  "experiments.getDistinctColumnValues",
  "experiments.getExperiment",
  "experiments.getExperimentAccess",
  "experiments.getExperimentDashboard",
  "experiments.getExperimentData",
  "experiments.getExperimentLocations",
  "experiments.getExperimentTableColumns",
  "experiments.getExperimentTables",
  "experiments.getExperimentVisualization",
  "experiments.getFlow",
  "experiments.listExperimentContributors",
  "experiments.listExperimentDashboards",
  "experiments.listExperimentMetadata",
  "experiments.listExperimentVisualizations",
  "experiments.listHomeExperiments",
  "experiments.queryExperimentData",
  "iot.getIotDeviceGroup",
  "iot.listCalibrationDefinitions",
  "iot.listDeviceExperiments",
  "iot.listIotDeviceGroups",
  "macros.getMacro",
  "macros.listCompatibleProtocols",
  "macros.listMacros",
  "metrics.getResourceMetrics",
  "metrics.getScopedMetrics",
  "organizations.getOrganization",
  "organizations.listGranteeTeams",
  "organizations.listOrganizationResources",
  "protocols.getProtocol",
  "protocols.listCompatibleMacros",
  "protocols.listProtocols",
  "search.globalSearch",
  "sharing.searchGranteeOrganizations",
  "workbooks.getWorkbook",
  "workbooks.getWorkbookVersion",
  "workbooks.listWorkbookVersions",
  "workbooks.listWorkbooks",
];

export function basicReads(routes: PublishedRoute[]) {
  const available = routes.filter(({ read, stream }) => read && !stream);
  return reviewedBasicReads.map((name) => {
    const route = available.find((item) => item.name === name);
    if (!route) throw new Error(`Reviewed basic read is no longer published: ${name}`);
    return route;
  });
}

export function checkInventory(names: string[], expected: PublishedRoute[]) {
  const wanted = [...TOOL_NAMES, ...expected.map(({ wire }) => wire)];
  expect(new Set(wanted).size, "Duplicate expected MCP names").toBe(wanted.length);
  const missing = wanted.filter((name) => !names.includes(name));
  const extra = names.filter((name) => !wanted.includes(name));
  if (missing.length || extra.length)
    throw new Error(
      `SDK tools/list differs from published grant. Missing [${missing.join(", ")}]. Extra [${extra.join(", ")}].`,
    );
  expect(new Set(names).size, "Duplicate SDK tools").toBe(names.length);
}

// A fuzzy result can contain other operations, so compare exact dotted names only.
export async function checkDotted(client: Client, name: string, visible: boolean) {
  const found = await client.callTool({ name: "find_operation", arguments: { query: name } });
  const { operations } = z
    .object({ operations: z.array(z.object({ name: z.string() })) })
    .parse(found.structuredContent);
  expect(
    operations.some((op) => op.name === name),
    "find_operation " + name,
  ).toBe(visible);
}
