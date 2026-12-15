import type { CalibrationListSort } from "@/hooks/iot/useCalibrationDefinitionListState/useCalibrationDefinitionListState";

import type {
  CalibrationDefinitionSummary,
  CalibrationFamily,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { Visibility } from "@repo/api/domains/visibility/visibility.schema";

interface Options {
  filters: { family: CalibrationFamily[]; visibility: Visibility[] };
  search: string;
  sort: CalibrationListSort[];
  familyLabel: (family: CalibrationFamily) => string;
  visibilityLabel: (visibility: Visibility) => string;
  locale: string;
}

export function filterAndSortCalibrationDefinitions(
  definitions: readonly CalibrationDefinitionSummary[],
  { filters, search, sort, familyLabel, visibilityLabel, locale }: Options,
): CalibrationDefinitionSummary[] {
  const needle = search.trim().toLowerCase();
  const matching = definitions.filter(
    (definition) =>
      (!filters.family.length || filters.family.includes(definition.family)) &&
      (!filters.visibility.length || filters.visibility.includes(definition.visibility)) &&
      (!needle ||
        definition.name.toLowerCase().includes(needle) ||
        (definition.description ?? "").toLowerCase().includes(needle)),
  );
  if (!sort.length) return matching;
  const collator = new Intl.Collator(locale);
  return matching.sort((a, b) => {
    for (const { field, direction } of sort) {
      let comparison: number;
      switch (field) {
        case "name":
          comparison = collator.compare(a.name, b.name);
          break;
        case "family":
          comparison = collator.compare(familyLabel(a.family), familyLabel(b.family));
          break;
        case "visibility":
          comparison = collator.compare(
            visibilityLabel(a.visibility),
            visibilityLabel(b.visibility),
          );
          break;
        case "updated":
          comparison = Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
          break;
      }
      if (comparison) return direction === "asc" ? comparison : -comparison;
    }
    return 0;
  });
}
