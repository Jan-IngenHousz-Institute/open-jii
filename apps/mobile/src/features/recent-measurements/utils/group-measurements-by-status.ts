import type { MeasurementItem } from "~/features/recent-measurements/hooks/use-all-measurements";
import type { MeasurementStatus } from "~/shared/db/measurement-status";

export interface MeasurementStatusGroup {
  status: MeasurementStatus;
  items: MeasurementItem[];
}

const GROUP_ORDER = ["failed", "pending", "successful"] as const;

/**
 * Failed, waiting, uploaded; groups without rows are left out. The loaded rows
 * arrive in this order, but a row that settles keeps its place in the cache and
 * only changes its status, so each group is put back in order here.
 */
export function groupMeasurementsByStatus(items: MeasurementItem[]): MeasurementStatusGroup[] {
  return GROUP_ORDER.map((status) => ({
    status,
    items: newestFirst(items.filter((item) => item.status === status)),
  })).filter((group) => group.items.length > 0);
}

// Timestamps are UTC ISO strings, so a lexicographic compare orders them.
function newestFirst(items: MeasurementItem[]): MeasurementItem[] {
  const isSorted = items.every((item, i) => i === 0 || items[i - 1].timestamp >= item.timestamp);
  if (isSorted) return items;
  return items.sort((a, b) =>
    a.timestamp === b.timestamp ? 0 : a.timestamp < b.timestamp ? 1 : -1,
  );
}
