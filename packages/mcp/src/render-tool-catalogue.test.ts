import { expect, it } from "vitest";

import { renderToolCatalogue } from "./render-tool-catalogue.ts";
import { TOOL_REGISTRY } from "./tool-registry.ts";
import type { CatalogueSection, ToolEntry } from "./tool-registry.ts";

it("renders the full catalogue for a fixed set of tools", () => {
  const listExperiments = {
    name: "list_experiments",
    title: "List experiments",
    description: "Lists experiments.",
    scopes: ["openjii:read"],
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    area: "experiments",
    catalogueSection: "finding-work",
    ticket: "OJD-1001",
  } satisfies ToolEntry;
  const fetchItem = {
    ...listExperiments,
    name: "fetch",
    title: "Read an item",
    description: "Reads one item.",
    catalogueSection: "reading-work",
    ticket: "OJD-1002",
  } satisfies ToolEntry;

  const markdown = renderToolCatalogue([listExperiments, fetchItem]);

  expect(markdown).toBe(
    [
      "One line for every tool the platform serves to external agents and to the assistant panel. " +
        "This page is rendered from the tool registry in `packages/mcp`. A tool is added there by " +
        "the ticket that builds it, with the name and the description a model reads.",
      "## Account",
      "No tool yet.",
      "## Finding work",
      "- `list_experiments`: Lists experiments. Requires `openjii:read`. Built by OJD-1001.",
      "## Reading work",
      "- `fetch`: Reads one item. Requires `openjii:read`. Built by OJD-1002.",
      "## Reading data",
      "No tool yet.",
      "## Writing work",
      "No tool yet.",
      "## Permissions",
      "Writes require opt-in `openjii:write` permission. Ask before each write. The client controls confirmation prompts.",
      "",
    ].join("\n\n"),
  );
});

it("lists every registered tool under its catalogue heading", () => {
  const headings = {
    account: "Account",
    "finding-work": "Finding work",
    "reading-work": "Reading work",
    "reading-data": "Reading data",
    "writing-work": "Writing work",
  } satisfies Record<CatalogueSection, string>;
  const entries = Object.values(TOOL_REGISTRY);
  const markdown = renderToolCatalogue(entries);
  const sections = new Map(
    markdown
      .split("\n\n## ")
      .slice(1)
      .map((section) => {
        const [heading, ...lines] = section.split("\n");
        return [heading, lines];
      }),
  );

  for (const heading of [...Object.values(headings), "Permissions"]) {
    expect(sections.has(heading), heading).toBe(true);
  }
  expect(sections.get("Account")?.join("\n")).toMatch(/^- `who_am_i`:.+Requires `openjii:read`\./m);
  for (const entry of entries) {
    expect(
      sections
        .get(headings[entry.catalogueSection])
        ?.some((line) => line.startsWith(`- \`${entry.name}\`:`)),
    ).toBe(true);
  }
});
