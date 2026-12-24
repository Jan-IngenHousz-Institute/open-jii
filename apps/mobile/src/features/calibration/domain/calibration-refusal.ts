import { ORPCError } from "@orpc/client";
import { z } from "zod";

import {
  zBenchReferenceDetails,
  zCalibrationNotReleasedDetails,
  zCalibrationSupersededDetails,
  zFirmwareNotReportedDetails,
  zFirmwareOutOfRangeDetails,
  zTestRunNotApprovableDetails,
  zUnitMismatchDetails,
} from "@repo/api/shared/errors";
import type { ReasonRefusal } from "@repo/api/shared/errors";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

// The reason codes a calibration can meet on the phone, each with its own values.
const zCalibrationReason = z.discriminatedUnion("code", [
  z.object({ code: z.literal("UNIT_MISMATCH"), details: zUnitMismatchDetails }),
  z.object({ code: z.literal("CALIBRATION_SUPERSEDED"), details: zCalibrationSupersededDetails }),
  z.object({ code: z.literal("TEST_RUN_NOT_APPROVABLE"), details: zTestRunNotApprovableDetails }),
  z.object({ code: z.literal("FIRMWARE_OUT_OF_RANGE"), details: zFirmwareOutOfRangeDetails }),
  z.object({ code: z.literal("FIRMWARE_NOT_REPORTED"), details: zFirmwareNotReportedDetails }),
  z.object({
    code: z.literal("CALIBRATION_NOT_RELEASED"),
    details: zCalibrationNotReleasedDetails,
  }),
  z.object({ code: z.literal("BENCH_REFERENCE"), details: zBenchReferenceDetails }),
]);

export type CalibrationReason = z.infer<typeof zCalibrationReason>;

const zAppRefusal = z.object({ code: z.string() });

/**
 * A refusal as the phone words it: a reason code with its values, a missing Can edit, any other
 * refusal, or a request the server did not answer or could not carry out.
 */
export type CalibrationRefusal =
  | { kind: "reason"; reason: CalibrationReason }
  | { kind: "forbidden" }
  /** The server's own sentence, in English, when openJII itself refused and not a gateway. */
  | { kind: "refused"; message: string | null }
  | { kind: "unreachable" }
  | { kind: "failed" };

const FORBIDDEN_STATUS = 403;
const SERVER_FAILURE_STATUS = 500;
/** Request timeout and too many requests: the server asks for the same request later. */
const LATER_STATUSES = [408, 429];

export function calibrationRefusal(error: unknown): CalibrationRefusal {
  const apiError = getOpenAPIError(error);
  if (apiError === undefined) {
    return { kind: "unreachable" };
  }

  const isServerFailure =
    apiError.status >= SERVER_FAILURE_STATUS || LATER_STATUSES.includes(apiError.status);
  if (isServerFailure) {
    return { kind: "failed" };
  }

  const data: unknown = apiError instanceof ORPCError ? apiError.data : undefined;
  const reason = zCalibrationReason.safeParse(data);
  if (reason.success) {
    return { kind: "reason", reason: reason.data };
  }
  if (apiError.status === FORBIDDEN_STATUS) {
    return { kind: "forbidden" };
  }

  return {
    kind: "refused",
    message: zAppRefusal.safeParse(data).success ? apiError.message : null,
  };
}

/** A refusal an answer carries as data, read as the refusal of a request would be. */
export function carriedRefusal(refusal: ReasonRefusal): CalibrationRefusal {
  const reason = zCalibrationReason.safeParse(refusal);
  return reason.success
    ? { kind: "reason", reason: reason.data }
    : { kind: "refused", message: null };
}

/** A later approval replaced the calibration, so what it applied is no longer in force. */
export function supersededRefusal(supersededAt: string): CalibrationRefusal {
  return {
    kind: "reason",
    reason: { code: "CALIBRATION_SUPERSEDED", details: { supersededAt } },
  };
}

export function isSuperseded(refusal: CalibrationRefusal): boolean {
  return refusal.kind === "reason" && refusal.reason.code === "CALIBRATION_SUPERSEDED";
}

/** A refusal stands however often the same request is sent; only a request that got none may pass. */
export function canSendAgain(refusal: CalibrationRefusal): boolean {
  return refusal.kind === "unreachable" || refusal.kind === "failed";
}
