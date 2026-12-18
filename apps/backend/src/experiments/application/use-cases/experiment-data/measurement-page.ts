import type { z } from "zod";

import { MAX_MEASUREMENT_PAGE } from "@repo/api/domains/experiment/data/bounded-measurements.schema";
import type { zMeasurementPageInfo } from "@repo/api/domains/experiment/data/bounded-measurements.schema";

import type { Result } from "../../../../common/utils/fp-utils";
import { AppError, success, failure } from "../../../../common/utils/fp-utils";

// Neither a cached listing nor a parallel count can establish that this page is the last.
export function measurementPage(
  { page, pageSize }: { page: number; pageSize: number },
  rowCount: number,
  query: { columns?: string | string[]; filters?: unknown[]; join?: unknown; flagged?: string },
): Result<z.infer<typeof zMeasurementPageInfo>> {
  const full = rowCount === pageSize;
  if (full && page >= MAX_MEASUREMENT_PAGE)
    return failure(AppError.badRequest("Page limit reached"));
  return success({
    totalsSource:
      query.columns?.length || query.filters?.length || query.join || query.flagged
        ? "separateQuery"
        : "tableMetadata",
    nextPage: full ? page + 1 : null,
  });
}
