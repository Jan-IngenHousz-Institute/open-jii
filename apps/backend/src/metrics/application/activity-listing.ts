import type { ResourceKind, ResourceSeries } from "@repo/api/domains/metrics/metrics.schema";

import { sortsByActivity, withoutActivity } from "../../common/utils/activity-sort";
import type { Result } from "../../common/utils/fp-utils";
import { success } from "../../common/utils/fp-utils";
import type { ResourceMetricsService } from "./resource-metrics.service";

interface SortKey {
  field: string;
}

export interface ActivityPage<Row> {
  items: (Row & { activity: ResourceSeries | null })[];
  totalCount: number;
  activityAvailable: boolean;
}

// Unpaged lists only need metrics for sorting. Pages also display the series,
// so both the order and the displayed values must come from the same snapshot.
export async function activityOrder<Key extends SortKey>(
  metrics: ResourceMetricsService,
  kind: ResourceKind,
  sort: Key[] | undefined,
  includeSeries = false,
) {
  const needsTotals = sortsByActivity(sort);
  const snapshot = needsTotals || includeSeries ? await metrics.activitySnapshot(kind) : undefined;
  return {
    sort: snapshot === null ? withoutActivity(sort) : sort,
    totals: needsTotals ? snapshot?.totals : undefined,
    snapshot,
  };
}

export async function activityPage<Key extends SortKey, Row extends { id: string }>(
  metrics: ResourceMetricsService,
  kind: ResourceKind,
  sort: Key[] | undefined,
  load: (
    sort: Key[] | undefined,
    totals?: ReadonlyMap<string, number>,
  ) => Promise<Result<{ items: Row[]; totalCount: number }>>,
): Promise<Result<ActivityPage<Row>>> {
  const order = await activityOrder(metrics, kind, sort, true);
  const page = await load(order.sort, order.totals);
  if (page.isFailure()) return page;

  // Only request series for IDs the repository has authorized.
  const { items, totalCount } = page.value;
  const series = order.snapshot?.seriesFor(items.map((item) => item.id));
  return success({
    items: items.map((item) => ({ ...item, activity: series?.get(item.id) ?? null })),
    totalCount,
    activityAvailable: !!order.snapshot,
  });
}
