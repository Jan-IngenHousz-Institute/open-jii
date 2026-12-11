import type { ToolEntry } from "./tool-registry.ts";

type RegisteredToolMetadata = Pick<ToolEntry, "name" | "title" | "description">;

interface ServedToolMetadata {
  name: string;
  title?: string;
  description?: string;
}

interface ToolMetadataDifference {
  name: string;
  field: "title" | "description";
  expected: string;
  actual: string | undefined;
}

export function checkToolRegistry(
  entries: readonly RegisteredToolMetadata[],
  tools: readonly ServedToolMetadata[],
) {
  const entriesByName = new Map(entries.map((entry) => [entry.name, entry]));
  const servedNames = new Set<string>();
  const duplicateServedNames = new Set<string>();
  const missingEntries: string[] = [];
  const differences: ToolMetadataDifference[] = [];

  for (const tool of tools) {
    if (servedNames.has(tool.name)) {
      duplicateServedNames.add(tool.name);
    }
    servedNames.add(tool.name);

    const entry = entriesByName.get(tool.name);
    if (!entry) {
      missingEntries.push(tool.name);
      continue;
    }

    for (const field of ["title", "description"] as const) {
      if (tool[field] !== entry[field]) {
        differences.push({
          name: tool.name,
          field,
          expected: entry[field],
          actual: tool[field],
        });
      }
    }
  }

  const missingTools = entries
    .filter((entry) => !servedNames.has(entry.name))
    .map((entry) => entry.name);

  return {
    missingEntries,
    missingTools,
    differences,
    duplicateServedNames: [...duplicateServedNames],
  };
}
