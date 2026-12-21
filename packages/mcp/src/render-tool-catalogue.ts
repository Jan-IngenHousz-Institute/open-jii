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
    "These compatibility tools come from the registry in `packages/mcp`. " +
      "Use `tools/list` on the authenticated MCP endpoint for the full list, including " +
      "API reads such as `workbooks_listWorkbookVersions` that the server derives from oRPC.",
    ...sections,
    "## Permissions",
    "Changes require approval for both `openjii:api:read` and `openjii:api:write`, plus the base read and write scopes. Ask before each write. The client controls confirmation prompts.",
    "",
  ].join("\n\n");
}
