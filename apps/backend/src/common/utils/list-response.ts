import type { Logger } from "@nestjs/common";

import { DEFAULT_PAGE_SIZE } from "@repo/api/shared/listing";
import type { PaginationQuery } from "@repo/api/shared/listing";

import { formatDatesList } from "./date-formatter";
import type { Result } from "./fp-utils";
import { throwOrpcFailure } from "./orpc-fp";
import { toPage } from "./pagination";

/** Unpaged pickers get rows. Overview pages also need totals and activity availability. */
export async function listResponse<T extends object, U extends object>(
  { page, pageSize = DEFAULT_PAGE_SIZE }: PaginationQuery,
  logger: Logger,
  all: () => Promise<Result<T[]>>,
  paged: (
    page: number,
    size: number,
  ) => Promise<Result<{ items: U[]; totalCount: number; activityAvailable: boolean }>>,
) {
  if (page === undefined) {
    const result = await all();
    if (result.isFailure()) return throwOrpcFailure(result, logger);
    return formatDatesList(result.value);
  }

  const result = await paged(page, pageSize);
  if (result.isFailure()) return throwOrpcFailure(result, logger);
  return {
    ...toPage(result.value, page, pageSize, formatDatesList),
    activityAvailable: result.value.activityAvailable,
  };
}
