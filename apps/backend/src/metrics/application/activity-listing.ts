import { Logger } from "@nestjs/common";

import type { ResourceKind, ResourceSeries } from "@repo/api/domains/metrics/metrics.schema";

import { sortsByActivity, withoutActivity } from "../../common/utils/activity-sort";
import type { Result } from "../../common/utils/fp-utils";
import { success } from "../../common/utils/fp-utils";
import type { ListingFilter } from "../../common/utils/search-listing";
import type { ResourceMetricsService } from "./resource-metrics.service";

export interface ActivityFilter extends ListingFilter {
  sort?: { field: string }[];
}

interface ListingRepository<Filter, Row, PageRow> {
  findAll(
    filter: Filter,
    limit?: number,
    totals?: ReadonlyMap<string, number>,
  ): Promise<Result<Row[]>>;
  findPage(
    page: number,
    size: number,
    filter: Filter,
    totals?: ReadonlyMap<string, number>,
  ): Promise<Result<{ items: PageRow[]; totalCount: number }>>;
}

interface ActivityPage<Row> {
  items: (Row & { activity: ResourceSeries | null })[];
  totalCount: number;
  activityAvailable: boolean;
}

/** Pickers only need metrics for sorting. Pages display the series from the same snapshot used for ordering. */
export abstract class ActivityListing<
  Filter extends ActivityFilter,
  Row extends { id: string },
  PageRow extends Row = Row,
> {
  private readonly logger = new Logger(this.constructor.name);

  protected constructor(
    private readonly kind: ResourceKind,
    private readonly repository: ListingRepository<Filter, Row, PageRow>,
    private readonly metrics: ResourceMetricsService,
  ) {}

  private async order(filter: Filter, page?: number, pageSize?: number) {
    this.logger.log({
      msg: `Listing ${this.kind}s`,
      operation: page === undefined ? "list" : "listPaginated",
      page,
      pageSize,
      scope: filter.scope,
      hasSearch: !!filter.search,
    });

    const byActivity = sortsByActivity(filter.sort);
    const snapshot =
      byActivity || page !== undefined ? await this.metrics.activitySnapshot(this.kind) : undefined;
    return {
      filter: byActivity && !snapshot ? { ...filter, sort: withoutActivity(filter.sort) } : filter,
      totals: byActivity ? snapshot?.totals : undefined,
      snapshot,
    };
  }

  async execute(filter: Filter): Promise<Result<Row[]>> {
    const order = await this.order(filter);
    return this.repository.findAll(order.filter, undefined, order.totals);
  }

  async executePaginated(
    page: number,
    size: number,
    filter: Filter,
  ): Promise<Result<ActivityPage<PageRow>>> {
    const order = await this.order(filter, page, size);
    const result = await this.repository.findPage(page, size, order.filter, order.totals);
    if (result.isFailure()) return result;

    // Only request series for IDs the repository has authorized.
    const { items, totalCount } = result.value;
    const series = order.snapshot?.seriesFor(items.map((item) => item.id));
    return success({
      items: items.map((item) => ({ ...item, activity: series?.get(item.id) ?? null })),
      totalCount,
      activityAvailable: !!order.snapshot,
    });
  }
}
