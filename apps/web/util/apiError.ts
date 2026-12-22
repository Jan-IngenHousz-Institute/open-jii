import { ORPCError, ResponseError } from "@orpc/client";
import z from "zod";

import type { FirmwareRange } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { REASON_CODES, isReasonCode } from "@repo/api/shared/errors";
import type { ReasonCode, ReasonCodeDetails, ReasonRefusal } from "@repo/api/shared/errors";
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

// A code in REASON_CODES without an English sentence fails the type check here.
type ReasonSentenceKey = `errors.reason.${keyof (typeof enCommon)["errors"]["reason"]}`;

type Translate = ReturnType<typeof useTranslation>["t"];

/** A sentence the app wrote for a reason code, or the server's own message. */
export type ApiErrorText =
  | { kind: "reason"; code: ReasonCode; text: string }
  | { kind: "message"; text: string };

const zIsoDateTime = z.string().datetime();

/** A time among a reason's values reads the way the page prints every other time. */
function localizeReasonValues(values: Record<string, unknown>, locale: string) {
  return Object.fromEntries(
    Object.entries(values).map(([field, value]) => {
      const time = zIsoDateTime.safeParse(value);
      return [field, time.success ? new Date(time.data).toLocaleString(locale) : value];
    }),
  );
}

function reasonSentence(
  code: string | undefined,
  details: unknown,
  t: Translate,
  locale: string,
): { code: ReasonCode; text: string } | null {
  if (code === undefined || !isReasonCode(code)) {
    return null;
  }

  const text = describeReason(code, details, t, locale);
  return text === null ? null : { code, text };
}

/**
 * A code `REASON_CODES` lists, with values its schema accepts, reads as the sentence at
 * `errors.reason.<CODE>` in the common namespace; every namespace falls back to common, so
 * any page's `t` finds it. Anything else reads as the server's message.
 */
export function describeApiError(error: unknown, t: Translate, locale: string): ApiErrorText {
  const parsed = parseApiError(error);

  const reason = reasonSentence(parsed?.code, parsed?.details, t, locale);
  if (reason !== null) {
    return { kind: "reason", ...reason };
  }

  const fallback = error instanceof Error ? error.message : String(error);
  return { kind: "message", text: parsed?.message ?? fallback };
}

/** The sentence for a reason code, or null when the values are not the ones its schema declares. */
export function describeReason(
  code: ReasonCode,
  details: unknown,
  t: Translate,
  locale: string,
): string | null {
  const values = REASON_CODES[code].safeParse(details);
  if (!values.success) {
    return null;
  }

  const key: ReasonSentenceKey = `errors.reason.${code}`;
  return t(key, localizeReasonValues(sentenceValues(values.data, t), locale));
}

/** `FIRMWARE_OUT_OF_RANGE` is the one code with structured values; its ranges reach the sentence as words. */
function sentenceValues(values: ReasonCodeDetails<ReasonCode>, t: Translate) {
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
