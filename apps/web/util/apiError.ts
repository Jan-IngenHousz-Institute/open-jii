import { ORPCError, ResponseError } from "@orpc/client";
import z from "zod";

import type { FirmwareRange } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { REASON_CODES, isReasonCode } from "@repo/api/shared/errors";
import type { ReasonCode, ReasonCodeDetails } from "@repo/api/shared/errors";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";
import type { useTranslation } from "@repo/i18n/client";
import type enCommon from "@repo/i18n/locales/en-US/common.json";

const apiError = z.object({
  code: z.string().optional(),
  message: z.string(),
});

const orpcData = z.object({
  issues: z.array(z.object({ rule: z.string(), path: z.string() })).optional(),
  code: z.string().optional(),
  details: z.unknown().optional(),
});

function hasBody(value: unknown): value is { body: unknown } {
  return typeof value === "object" && value !== null && "body" in value;
}

/**
 * Normalizes a thrown API error into `{ message, code?, details? }`.
 *
 * oRPC's OpenAPILink surfaces errors two ways:
 * - A proper oRPC error carries the user message at `.message`, the app code
 *   at `.data.code` (the top-level `.code` is the HTTP-semantic oRPC code), and
 *   for a reason code the contract lists, its values at `.data.details`. The
 *   caller narrows those values with the code's schema.
 * - A non-oRPC-envelope response (the better-auth guard's 401, a proxy/gateway 5xx)
 *   carries its payload in `.response.body` in v2 or `.data.body` in v1. A body without a `message` is opaque; return undefined so the
 *   caller shows its own fallback.
 *
 * The native upload endpoint throws a plain error carrying `{ body: { message, code } }`.
 */
export function parseApiError(
  error: unknown,
): { code?: string; message: string; details?: unknown } | undefined {
  if (error instanceof ResponseError) {
    const payload = apiError.safeParse(error.response.body);
    return payload.success ? payload.data : undefined;
  }
  if (error instanceof ORPCError) {
    if (hasBody(error.data)) {
      const wrapped = apiError.safeParse(error.data.body);
      return wrapped.success ? wrapped.data : undefined;
    }
    const data = orpcData.safeParse(error.data);
    const issue = data.data?.issues?.find((i) => i.rule.startsWith("multispeq."));
    return {
      message: issue?.path ? error.message + " · " + issue.path : error.message,
      code: data.data?.code,
      details: data.data?.details,
    };
  }

  if (typeof error === "object" && error !== null && "body" in error) {
    const result = apiError.safeParse(error.body);
    if (result.success) return result.data;
  }

  return undefined;
}

const SERVER_FAILURE_STATUS = 500;
/** Request timeout and too many requests: the server asks for the same request later. */
const LATER_STATUSES = [408, 429];

/**
 * The server answered and said no, so the same request sent again gets the same answer. A
 * request that got no answer, or that the server could not carry out, may pass the next time.
 */
export function isRefusal(error: unknown): boolean {
  const status = getOpenAPIError(error)?.status;
  return status !== undefined && status < SERVER_FAILURE_STATUS && !LATER_STATUSES.includes(status);
}

// A code in REASON_CODES without an English sentence fails the type check here.
type ReasonSentenceKey = `errors.reason.${keyof (typeof enCommon)["errors"]["reason"]}`;

type Translate = ReturnType<typeof useTranslation>["t"];

/** A sentence the app wrote for a reason code, or the server's own message. */
export type ApiErrorText = { kind: "reason"; text: string } | { kind: "message"; text: string };

/**
 * A code `REASON_CODES` lists, with values its schema accepts, reads as the sentence at
 * `errors.reason.<CODE>` in the common namespace; every namespace falls back to common, so
 * any page's `t` finds it. Anything else reads as the server's message.
 */
export function describeApiError(error: unknown, t: Translate): ApiErrorText {
  const parsed = parseApiError(error);

  if (parsed?.code !== undefined && isReasonCode(parsed.code)) {
    const values = REASON_CODES[parsed.code].safeParse(parsed.details);
    if (values.success) {
      const key: ReasonSentenceKey = `errors.reason.${parsed.code}`;
      return { kind: "reason", text: t(key, sentenceValues(values.data, t)) };
    }
  }

  const fallback = error instanceof Error ? error.message : String(error);
  return { kind: "message", text: parsed?.message ?? fallback };
}

/** Only the firmware codes carry structured values; their ranges reach the sentence as words. */
function sentenceValues(values: ReasonCodeDetails<ReasonCode>, t: Translate) {
  if ("range" in values) {
    return { ...values, range: firmwareRangeInWords(values.range, t) };
  }
  if (!("ranges" in values)) {
    return values;
  }

  const ranges = values.ranges
    .toSorted((a, b) => a.version - b.version)
    .map((range) => firmwareRangeInWords(range, t));
  return { ...values, ranges: [...new Set(ranges)] };
}

export function firmwareRangeInWords(
  { minFirmwareVersion: oldest, maxFirmwareVersion: newest }: FirmwareRange,
  t: Translate,
) {
  if (oldest !== null && newest !== null) {
    return t("errors.firmwareRange.between", { oldest, newest });
  }
  if (oldest !== null) {
    return t("errors.firmwareRange.from", { oldest });
  }
  if (newest !== null) {
    return t("errors.firmwareRange.upTo", { newest });
  }
  return t("errors.firmwareRange.any");
}
