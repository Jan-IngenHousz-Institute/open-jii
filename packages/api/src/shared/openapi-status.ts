import { COMMON_ERROR_STATUSES } from "@orpc/client";

// v2 resolves error codes at the transport boundary, independently of the schema.
export const openAPIErrorStatuses = {
  ...COMMON_ERROR_STATUSES,
  stale_source: 409,
  missing_workbook_source: 409,
  idempotency_conflict: 409,
  access_lost: 403,
  rate_limited: 429,
} as const;
