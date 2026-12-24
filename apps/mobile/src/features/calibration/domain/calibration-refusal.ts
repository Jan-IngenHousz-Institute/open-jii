import { ORPCError } from "@orpc/client";
import { z } from "zod";

import {
  zCalibrationNotReleasedDetails,
  zCalibrationSupersededDetails,
  zFirmwareOutOfRangeDetails,
  zTestRunNotApprovableDetails,
  zUnitMismatchDetails,
} from "@repo/api/shared/errors";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

// The reason codes a calibration can meet on the phone, each with its own values.
const zCalibrationReason = z.discriminatedUnion("code", [
  z.object({ code: z.literal("UNIT_MISMATCH"), details: zUnitMismatchDetails }),
  z.object({ code: z.literal("CALIBRATION_SUPERSEDED"), details: zCalibrationSupersededDetails }),
  z.object({ code: z.literal("TEST_RUN_NOT_APPROVABLE"), details: zTestRunNotApprovableDetails }),
  z.object({ code: z.literal("FIRMWARE_OUT_OF_RANGE"), details: zFirmwareOutOfRangeDetails }),
  z.object({
    code: z.literal("CALIBRATION_NOT_RELEASED"),
    details: zCalibrationNotReleasedDetails,
  }),
]);

export type CalibrationReason = z.infer<typeof zCalibrationReason>;

/**
 * A refusal as the phone words it: a reason code with its values, a missing Can edit, no
 * answer at all, or a refusal without a code, which the server could only say in English.
 */
export type CalibrationRefusal =
  | { kind: "reason"; reason: CalibrationReason }
  | { kind: "forbidden" }
  | { kind: "unreachable" }
  | { kind: "failed" };

const FORBIDDEN_STATUS = 403;

export function calibrationRefusal(error: unknown): CalibrationRefusal {
  const apiError = getOpenAPIError(error);
  if (apiError === undefined) {
    return { kind: "unreachable" };
  }

  const reason = zCalibrationReason.safeParse(
    apiError instanceof ORPCError ? apiError.data : undefined,
  );
  if (reason.success) {
    return { kind: "reason", reason: reason.data };
  }

  return apiError.status === FORBIDDEN_STATUS ? { kind: "forbidden" } : { kind: "failed" };
}

/** A later approval replaced the calibration, so the same report is refused however often it is sent. */
export function isRefusedForGood(refusal: CalibrationRefusal): boolean {
  return refusal.kind === "reason" && refusal.reason.code === "CALIBRATION_SUPERSEDED";
}
