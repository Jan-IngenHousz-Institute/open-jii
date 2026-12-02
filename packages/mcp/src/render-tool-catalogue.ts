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
      .map((entry) => `- \`${entry.name}\` ${entry.description} Built by ${entry.ticket}.`);
    return [`## ${heading}`, ...tools].join("\n\n");
  });

  return [
    "One line for every tool the platform serves to external agents and to the assistant panel.",
    ...sections,
    "## Not in the first release",
    "The first release is read-only. When a future tool needs write access, it will request " +
      "permission and ask the researcher to confirm the change.",
    "",
  ].join("\n\n");
}
