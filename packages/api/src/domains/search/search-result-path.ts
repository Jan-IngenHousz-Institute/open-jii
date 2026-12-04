import type { SearchResult } from "./search.schema.ts";

export function experimentPath(id: string): string {
  return `/platform/experiments/${id}`;
}

export function searchResultPath({ type, id, parent }: SearchResult): string | null {
  switch (type) {
    case "experiment":
      return experimentPath(id);
    case "protocol":
      return `/platform/protocols/${id}`;
    case "macro":
      return `/platform/macros/${id}`;
    case "workbook":
      return `/platform/workbooks/${id}`;
    case "calibration_definition":
      return `/platform/calibrations/${id}`;
    case "organization":
      return `/platform/organizations/${id}`;
    case "dashboard":
      return parent && `${experimentPath(parent.id)}/dashboards/${id}`;
    case "visualization":
      return parent && `${experimentPath(parent.id)}/analysis/visualizations/${id}`;
    case "device":
      return `/platform/devices/${id}`;
  }
}
