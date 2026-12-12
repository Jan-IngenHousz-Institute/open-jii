import type { Logger } from "@nestjs/common";

import type { Visibility } from "@repo/api/domains/visibility/visibility.schema";
import { DEFAULT_PAGE_SIZE, resolveListScope } from "@repo/api/shared/listing";
import type { PaginationQuery } from "@repo/api/shared/listing";

import { formatDatesList } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { toPage } from "../../common/utils/pagination";
import type { ActivityFilter, ActivityListing } from "../../metrics/application/activity-listing";

/** Use the same access filters for the four activity-backed lists. */
export function listFilters<Sort>(
  userId: string,
  input: Parameters<typeof resolveListScope>[0] & {
    query?: string;
    sort?: Sort;
    visibility?: Visibility[];
  },
) {
  const { query: search, sort, visibility } = input;
  return { userId, search, sort, scope: resolveListScope(input), visibilities: visibility };
}

/** Unpaged pickers get rows. Overview pages also need totals and activity availability. */
export async function listResponse<
  Filter extends ActivityFilter,
  Row extends { id: string },
  PageRow extends Row,
>(
  { page, pageSize = DEFAULT_PAGE_SIZE }: PaginationQuery,
  logger: Logger,
  list: ActivityListing<Filter, Row, PageRow>,
  filter: NoInfer<Filter>,
) {
  if (page === undefined) {
    const result = await list.execute(filter);
    if (result.isFailure()) return throwOrpcFailure(result, logger);
    return formatDatesList(result.value);
  }

  const result = await list.executePaginated(page, pageSize, filter);
  if (result.isFailure()) return throwOrpcFailure(result, logger);
  return {
    ...toPage(result.value, page, pageSize, formatDatesList),
    activityAvailable: result.value.activityAvailable,
  };
}
