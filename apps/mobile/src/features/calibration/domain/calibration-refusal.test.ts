import { ORPCError } from "@orpc/client";
import { describe, expect, it } from "vitest";

import { calibrationRefusal } from "./calibration-refusal";

// As the OpenAPI link decodes it: the HTTP status rides beside the oRPC error.
function refusedWith(status: number, data?: unknown) {
  return Object.assign(new ORPCError("REFUSED", { message: "Refused in English", data }), {
    status,
  });
}

describe("calibrationRefusal", () => {
  it("reads a reason code with its values", () => {
    const error = refusedWith(409, {
      code: "UNIT_MISMATCH",
      details: { deviceSerial: "A0:B1:C2:D3:E4:F5", reportedSerial: "A0:B1:C2:D3:E4:F6" },
    });

    expect(calibrationRefusal(error)).toEqual({
      kind: "reason",
      reason: {
        code: "UNIT_MISMATCH",
        details: { deviceSerial: "A0:B1:C2:D3:E4:F5", reportedSerial: "A0:B1:C2:D3:E4:F6" },
      },
    });
  });

  it("reads a firmware refusal with the firmware and its ranges", () => {
    const details = {
      firmwareVersion: "1.2.0",
      ranges: [{ version: 1, minFirmwareVersion: "1.3.0", maxFirmwareVersion: null }],
    };

    expect(
      calibrationRefusal(refusedWith(422, { code: "FIRMWARE_OUT_OF_RANGE", details })),
    ).toEqual({ kind: "reason", reason: { code: "FIRMWARE_OUT_OF_RANGE", details } });
  });

  it("reads a code whose values do not fit its schema as a refusal without a code", () => {
    const error = refusedWith(409, { code: "UNIT_MISMATCH", details: { deviceSerial: 4 } });

    expect(calibrationRefusal(error)).toEqual({ kind: "failed" });
  });

  it("reads a refusal without a code on a 403 as missing Can edit", () => {
    expect(calibrationRefusal(refusedWith(403))).toEqual({ kind: "forbidden" });
  });

  it("reads no answer at all as unreachable", () => {
    expect(calibrationRefusal(new TypeError("Network request failed"))).toEqual({
      kind: "unreachable",
    });
  });
});
