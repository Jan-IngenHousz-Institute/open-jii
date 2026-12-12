import type { ToolEntry } from "./tool-registry.ts";

type RegisteredToolMetadata = Pick<
  ToolEntry,
  "name" | "title" | "description" | "annotations" | "scopes"
>;
type ToolAnnotation = keyof ToolEntry["annotations"];

interface ServedToolMetadata {
  name: string;
  title?: string;
  description?: string;
  annotations?: Partial<ToolEntry["annotations"]>;
  scopes?: readonly string[];
}

interface ToolMetadataDifference {
  name: string;
  field: "title" | "description" | "scopes" | `annotations.${ToolAnnotation}`;
  expected: string | boolean | readonly string[];
  actual: string | boolean | readonly string[] | undefined;
}

const annotations = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const;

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

    for (const annotation of annotations) {
      if (tool.annotations?.[annotation] !== entry.annotations[annotation]) {
        differences.push({
          name: tool.name,
          field: `annotations.${annotation}`,
          expected: entry.annotations[annotation],
          actual: tool.annotations?.[annotation],
        });
      }
    }

    if (tool.scopes?.slice().sort().join(" ") !== entry.scopes.slice().sort().join(" ")) {
      differences.push({
        name: tool.name,
        field: "scopes",
        expected: entry.scopes,
        actual: tool.scopes,
      });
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
