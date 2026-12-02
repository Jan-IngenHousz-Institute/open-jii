import { expect, it } from "vitest";

import { renderToolCatalogue } from "./render-tool-catalogue.ts";
import { TOOL_NAMES, TOOL_REGISTRY } from "./tool-registry.ts";
import type { ToolEntry } from "./tool-registry.ts";

it("renders the catalogue copy, registered tool, and empty sections", () => {
  const [name] = TOOL_NAMES;
  const entry = TOOL_REGISTRY[name];
  const markdown = renderToolCatalogue(Object.values(TOOL_REGISTRY));

  expect(markdown).toBe(
    [
      "One line for every tool the platform serves to external agents and to the assistant panel. " +
        "This page is rendered from the tool registry in `packages/mcp`. A tool is added there by " +
        "the ticket that builds it, with the name and the description a model reads.",
      "## Account",
      `- \`${entry.name}\`: ${entry.description} Built by ${entry.ticket}.`,
      "## Finding work",
      "No tool yet.",
      "## Reading work",
      "No tool yet.",
      "## Reading data",
      "No tool yet.",
      "## Not in the first release",
      "No tool changes anything. The permission for changes exists and is asked for only when a " +
        "tool that needs it is called, so the first such tool brings its own confirm step and its own ticket.",
      "",
    ].join("\n\n"),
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
