import { parseApiError } from "@/util/apiError";

import { isReasonCode } from "@repo/api/shared/errors";
import type { ReasonCode } from "@repo/api/shared/errors";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

export type Refusal =
  | "unavailable"
  | "paused"
  | "limit"
  | "running"
  | "tooLong"
  | "page"
  | "noAccess"
  | "other";

const REFUSALS: Partial<Record<ReasonCode, Refusal>> = {
  ASSISTANT_UNAVAILABLE: "unavailable",
  ASSISTANT_PAUSED: "paused",
  ASSISTANT_DAILY_LIMIT: "limit",
  ASSISTANT_ANSWER_RUNNING: "running",
  ASSISTANT_QUESTION_TOO_LONG: "tooLong",
  ASSISTANT_PAGE_UNAVAILABLE: "page",
};

/** Whether nobody knows if the server did what was asked: its answer got lost or never came. */
export function isOutcomeUnknown(error: unknown): boolean {
  const status = getOpenAPIError(error)?.status;
  return status === undefined || status === 502 || status === 504;
}

/** Why the assistant did not do what was asked, or null when nothing went wrong. */
export function refusalOf(error: unknown): Refusal | null {
  if (!error) return null;
  const code = parseApiError(error)?.code;
  const status = getOpenAPIError(error)?.status;
  const known = code && isReasonCode(code) ? REFUSALS[code] : undefined;
  return known ?? (status === 401 || status === 403 ? "noAccess" : "other");
}
