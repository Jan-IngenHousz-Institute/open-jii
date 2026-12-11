import { experimentPath } from "../experiment/experiment-path.ts";
import type { SearchResult } from "./search.schema.ts";

export function searchResultPath({
  type,
  id,
  parent,
}: Pick<SearchResult, "type" | "id" | "parent">): string | null {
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
