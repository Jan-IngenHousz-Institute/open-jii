import type { CatalogueSection, ToolEntry } from "./tool-registry.ts";

const SECTION_HEADINGS = {
  account: "Account",
  "finding-work": "Finding work",
  "reading-work": "Reading work",
  "reading-data": "Reading data",
  "writing-work": "Writing work",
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
    "## Permissions",
    "Writes require opt-in `openjii:write` permission. Ask before each write. The client controls confirmation prompts.",
    "",
  ].join("\n\n");
}
