import { expect, it } from "vitest";

import { renderToolCatalogue } from "./render-tool-catalogue.ts";
import { TOOL_NAMES, TOOL_REGISTRY } from "./tool-registry.ts";
import type { ToolEntry } from "./tool-registry.ts";

it("renders each catalogue section and prints the registered tool under Account", () => {
  const [name] = TOOL_NAMES;
  const entry = TOOL_REGISTRY[name];
  const markdown = renderToolCatalogue(Object.values(TOOL_REGISTRY));

  expect(markdown.match(/^## .+$/gm)).toEqual([
    "## Account",
    "## Finding work",
    "## Reading work",
    "## Reading data",
    "## Not in the first release",
  ]);
  expect(markdown).toContain(
    `## Account\n\n- \`${entry.name}\` ${entry.description} Built by ${entry.ticket}.\n\n## Finding work`,
  );
});

it("renders tools in the same domain under their respective catalogue headings", () => {
  const experimentTools = [
    {
      ...TOOL_REGISTRY.who_am_i,
      name: "list_experiments",
      area: "experiments",
      catalogueSection: "finding-work",
    },
    {
      ...TOOL_REGISTRY.who_am_i,
      name: "get_experiment",
      area: "experiments",
      catalogueSection: "reading-work",
    },
  ] satisfies ToolEntry[];

  const markdown = renderToolCatalogue(experimentTools);

  expect(markdown).toContain("## Finding work\n\n- `list_experiments`");
  expect(markdown).toContain("## Reading work\n\n- `get_experiment`");
});
