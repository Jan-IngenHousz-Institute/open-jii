import type { CatalogueSection, ToolEntry } from "./tool-registry.ts";

const SECTION_HEADINGS = {
  account: "Account",
  "finding-work": "Finding work",
  "reading-work": "Reading work",
  "reading-data": "Reading data",
} satisfies Record<CatalogueSection, string>;

export function renderToolCatalogue(entries: readonly ToolEntry[]): string {
  const sections = Object.entries(SECTION_HEADINGS).map(([section, heading]) => {
    const tools = entries
      .filter((entry) => entry.catalogueSection === section)
      .map((entry) => {
        const scopes = entry.scopes.map((scope) => `\`${scope}\``).join(", ");
        return `- \`${entry.name}\`: ${entry.description} Requires ${scopes}. Built by ${entry.ticket}.`;
      });
    const body = tools.length > 0 ? tools.join("\n") : "No tool yet.";

    return `## ${heading}\n\n${body}`;
  });

  return [
    "One line for every tool the platform serves to external agents and to the assistant panel. " +
      "This page is rendered from the tool registry in `packages/mcp`. A tool is added there by " +
      "the ticket that builds it, with the name and the description a model reads.",
    ...sections,
    "## Not in the first release",
    "Every tool in this release is read-only. The first tool that makes changes will have its own permission and confirmation step.",
    "",
  ].join("\n\n");
}
