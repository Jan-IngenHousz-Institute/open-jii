import { z } from "zod";

import type { AssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import { experimentPath } from "@repo/api/domains/experiment/experiment-path";
import { searchResultPath } from "@repo/api/domains/search/search-result-path";
import { zSearchResult, zSearchResultType } from "@repo/api/domains/search/search.schema";
import type { SearchResultType } from "@repo/api/domains/search/search.schema";

/** The operations that return items of one kind, one or a list. */
const ITEM_OPERATIONS: Partial<Record<string, SearchResultType>> = {
  "experiments.listHomeExperiments": "experiment",
  "experiments.getExperiment": "experiment",
  "experiments.listExperimentDashboards": "dashboard",
  "experiments.getExperimentDashboard": "dashboard",
  "experiments.listExperimentVisualizations": "visualization",
  "experiments.getExperimentVisualization": "visualization",
  "iot.listDeviceExperiments": "experiment",
  "iot.listCalibrationDefinitions": "calibration_definition",
  "macros.listMacros": "macro",
  "macros.getMacro": "macro",
  "organizations.getOrganization": "organization",
  "protocols.listProtocols": "protocol",
  "protocols.getProtocol": "protocol",
  "sharing.searchGranteeOrganizations": "organization",
  "workbooks.listWorkbooks": "workbook",
  "workbooks.getWorkbook": "workbook",
};

export const itemTypeOf = (operation: string) => ITEM_OPERATIONS[operation];

const zItem = z.object({
  id: z.string(),
  // An organization has a type of its own, such as `university`.
  type: z.unknown().optional(),
  status: z.unknown().optional(),
  title: z.string().optional(),
  name: z.string().optional(),
  parent: zSearchResult.shape.parent.optional(),
  experimentId: z.string().optional(),
});

/** Null for an entry that is not an item with a page. */
export function itemSource(entry: unknown, type?: SearchResultType): AssistantSource | null {
  const item = zItem.safeParse(entry).data;
  const itemType = type ?? zSearchResultType.safeParse(item?.type).data;
  const title = item?.title ?? item?.name;
  if (!item || !itemType || !title) return null;

  const { id, status, experimentId } = item;
  const owner = experimentId
    ? ({ type: "experiment", id: experimentId, title: "" } as const)
    : null;
  const parent = item.parent ?? owner;
  const path =
    itemType === "experiment"
      ? experimentPath(id, status === "archived")
      : searchResultPath({ type: itemType, id, parent });
  return path ? { kind: "item", itemType, title, path } : null;
}
