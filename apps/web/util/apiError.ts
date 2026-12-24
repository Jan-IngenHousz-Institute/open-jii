import { ORPCError, ResponseError } from "@orpc/client";
import z from "zod";

import type { FirmwareRange } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  REASON_CODES,
  isFitValueCheck,
  isReasonCode,
  zOutputSchemaFailedDetails,
} from "@repo/api/shared/errors";
import type { ReasonCode, ReasonCodeDetails, ReasonRefusal } from "@repo/api/shared/errors";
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
/** Signed out, timed out or asked too often: the same request may pass later. */
const LATER_STATUSES = [401, 408, 429];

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
// Likewise a fit check that carries a value, for the sentence it reads as without one.
type NotComputedSentenceKey =
  `errors.reasonNotComputed.${keyof (typeof enCommon)["errors"]["reasonNotComputed"]}`;

type Translate = ReturnType<typeof useTranslation>["t"];

/** A sentence the app wrote, for a reason code or for no answer at all, or the server's own message. */
export type ApiErrorText =
  | { kind: "reason"; code: ReasonCode; text: string }
  | { kind: "unreachable"; text: string }
  | { kind: "message"; text: string };

const zIsoDateTime = z.string().datetime();

/**
 * A value as its sentence prints it: a time the way the page prints every other time, a whole
 * number exactly, any other to six significant digits, and an unbounded side of a range, which a
 * sandbox sends as null, as infinity.
 */
function formatReasonValue(name: string, value: unknown, locale: string): string | null {
  if (typeof value === "string") {
    const time = zIsoDateTime.safeParse(value);
    return time.success ? new Date(time.data).toLocaleString(locale) : value;
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? value.toString() : Number(value.toPrecision(6)).toString();
  }
  if (value === null && name === "min") return "-∞";
  if (value === null && name === "max") return "∞";
  return null;
}

/**
 * The sentence at `errors.reason.<CODE>` for a code `REASON_CODES` lists with values its schema
 * accepts, or null for anything else; every namespace falls back to common, so any page's `t`
 * finds it.
 */
export function describeReason(
  code: string,
  values: unknown,
  t: Translate,
  locale: string,
): string | null {
  if (!isReasonCode(code)) return null;

  const parsed = REASON_CODES[code].safeParse(values);
  if (!parsed.success) return null;

  const formatted: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(parsed.data)) {
    const text = formatReasonValue(name, value, locale);
    if (text !== null) formatted[name] = text;
  }
  if ("range" in parsed.data) formatted.range = firmwareRangeInWords(parsed.data.range, t);
  if ("ranges" in parsed.data) formatted.ranges = firmwareRangesInWords(parsed.data.ranges, t);

  const isNotComputed = "value" in parsed.data && parsed.data.value === null;
  if (isFitValueCheck(code) && isNotComputed) {
    const key: NotComputedSentenceKey = `errors.reasonNotComputed.${code}`;
    return t(key, formatted);
  }

  const key: ReasonSentenceKey = `errors.reason.${code}`;
  return t(key, formatted);
}

function reasonSentence(
  code: string | undefined,
  details: unknown,
  t: Translate,
  locale: string,
): { code: ReasonCode; text: string } | null {
  if (code === undefined || !isReasonCode(code)) return null;

  const text = describeReason(code, details, t, locale);
  return text === null ? null : { code, text };
}

/**
 * The sentence of a failed API call: the one its code lists, the one for a call that got no
 * answer, or the server's own message. The client hands on whatever `fetch` rejects with, a lost
 * network and a timeout alike, so a call that got no answer is known by its missing status.
 */
export function describeApiError(error: unknown, t: Translate, locale: string): ApiErrorText {
  const parsed = parseApiError(error);

  const reason = reasonSentence(parsed?.code, parsed?.details, t, locale);
  if (reason !== null) return { kind: "reason", ...reason };

  const isUnanswered = parsed === undefined && getOpenAPIError(error) === undefined;
  if (isUnanswered) return { kind: "unreachable", text: t("errors.unreachable") };

  const fallback = error instanceof Error ? error.message : String(error);
  return { kind: "message", text: parsed?.message ?? fallback };
}

/** Each failed check's sentence when the output schema refused the blocks, empty otherwise. */
export function describeOutputSchemaChecks(error: unknown, t: Translate, locale: string): string[] {
  const parsed = parseApiError(error);
  if (parsed?.code !== "OUTPUT_SCHEMA_FAILED") return [];

  const details = zOutputSchemaFailedDetails.safeParse(parsed.details);
  if (!details.success) return [];

  return details.data.checks.flatMap(
    (check) => describeReason(check.code, check.values, t, locale) ?? [],
  );
}

/** Only the firmware codes carry a range; it reaches the sentence as words. */
function firmwareRangesInWords(
  ranges: ReasonCodeDetails<"FIRMWARE_OUT_OF_RANGE">["ranges"],
  t: Translate,
): string[] {
  const words = ranges
    .toSorted((a, b) => a.version - b.version)
    .map((range) => firmwareRangeInWords(range, t));
  return [...new Set(words)];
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

/** A batch row's refusal reads like a thrown one: its reason's sentence, else the server's message. */
export function describeRowError(
  error: string,
  reason: ReasonRefusal | null,
  t: Translate,
  locale: string,
): ApiErrorText {
  const sentence = reason === null ? null : reasonSentence(reason.code, reason.details, t, locale);
  return sentence === null ? { kind: "message", text: error } : { kind: "reason", ...sentence };
}
