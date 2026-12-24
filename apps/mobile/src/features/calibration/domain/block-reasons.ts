import { z } from "zod";

import type { CalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

// Null where the fit could not compute the value.
const zFound = z.number().nullable();
const zBelowMin = z.object({ value: zFound, min: z.number() });
const zAboveMax = z.object({ value: zFound, max: z.number() });
const zNoValues = z.object({});

/** The checks that hold a value the fit found against a bound. */
const zBoundCheck = z.discriminatedUnion("code", [
  z.object({ code: z.literal("FIT_ILL_CONDITIONED"), values: zAboveMax }),
  z.object({
    code: z.literal("FIT_COEFFICIENT_OUT_OF_RANGE"),
    // An open side of the range is null.
    values: z.object({
      coefficient: z.string(),
      value: zFound,
      min: z.number().nullable(),
      max: z.number().nullable(),
    }),
  }),
  z.object({ code: z.literal("FIT_R2_BELOW_MIN"), values: zBelowMin }),
  z.object({ code: z.literal("FIT_NRMSE_ABOVE_MAX"), values: zAboveMax }),
  z.object({ code: z.literal("FIT_RESIDUAL_ABOVE_MAX"), values: zAboveMax }),
  z.object({ code: z.literal("FIT_INTERCEPT_ABOVE_MAX"), values: zAboveMax }),
]);

const zFitCheck = z.union([
  zBoundCheck,
  z.discriminatedUnion("code", [
    z.object({
      code: z.literal("FIT_TOO_FEW_POINTS"),
      values: z.object({ points: z.number(), required: z.number() }),
    }),
    z.object({ code: z.literal("FIT_NOT_FINITE"), values: zNoValues }),
    z.object({ code: z.literal("FIT_NEGATIVE"), values: zNoValues }),
    z.object({ code: z.literal("FIT_NO_SPAN"), values: zNoValues }),
    z.object({ code: z.literal("FIT_DEVICE_NOT_MONOTONIC"), values: zNoValues }),
    z.object({ code: z.literal("FIT_REFERENCE_NOT_MONOTONIC"), values: zNoValues }),
    z.object({ code: z.literal("FIT_COLLINEAR"), values: zNoValues }),
  ]),
]);

/** A check a block's fit failed, as its script coded it. */
export type FitCheck = z.infer<typeof zFitCheck>;

/** The script's codes, each beside the sentence it stands for in the reasons list. */
const zReasonCodes = z.array(
  z.object({ code: z.string(), values: z.unknown(), reason: z.string() }),
);

export interface BlockReason {
  /** The script's own English. */
  text: string;
  /** Null for a reason without a code the phone can word, which reads as written. */
  check: FitCheck | null;
}

export function isNotComputed(check: FitCheck): check is z.infer<typeof zBoundCheck> {
  return "value" in check.values && check.values.value === null;
}

/**
 * Why a block failed or was skipped. A script often joins its reasons into the block's own, which
 * the list already says, so that one is left out.
 */
export function blockReasons({ reason, quality }: CalibrationBlock): BlockReason[] {
  const listed = Array.isArray(quality?.reasons) ? quality.reasons.map(String) : [];
  const codes = zReasonCodes.safeParse(quality?.reason_codes).data ?? [];

  const isRepeated =
    reason !== undefined && reason.split("; ").every((part) => listed.includes(part));
  const ownReasons = reason === undefined || isRepeated ? [] : [reason];

  return [...ownReasons, ...listed].map((text) => {
    const coded = codes.find((entry) => entry.reason === text);
    return { text, check: zFitCheck.safeParse(coded).data ?? null };
  });
}
