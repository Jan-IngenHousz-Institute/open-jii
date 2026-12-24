import { ORPCError } from "@orpc/client";
import { describe, expect, it } from "vitest";

import { calibrationRefusal, canSendAgain, carriedRefusal } from "./calibration-refusal";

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

  it("reads the refusal of a sensor that named no firmware with the released ranges", () => {
    const details = {
      ranges: [{ version: 1, minFirmwareVersion: "1.3.0", maxFirmwareVersion: null }],
    };

    expect(
      calibrationRefusal(refusedWith(422, { code: "FIRMWARE_NOT_REPORTED", details })),
    ).toEqual({ kind: "reason", reason: { code: "FIRMWARE_NOT_REPORTED", details } });
  });

  it("reads the refusal of a device marked as a bench reference with its serial", () => {
    const details = { deviceSerial: "A4:CF:12:6B:3E:01" };

    expect(calibrationRefusal(refusedWith(400, { code: "BENCH_REFERENCE", details }))).toEqual({
      kind: "reason",
      reason: { code: "BENCH_REFERENCE", details },
    });
  });

  it("keeps the server's sentence for a code the phone does not know", () => {
    const error = refusedWith(409, {
      code: "A_LATER_CODE",
      details: { deviceSerial: "A4:CF:12:6B:3E:01" },
    });

    expect(calibrationRefusal(error)).toEqual({ kind: "refused", message: "Refused in English" });
  });

  it("keeps the server's sentence for a known code whose values do not fit its schema", () => {
    const error = refusedWith(409, { code: "UNIT_MISMATCH", details: { deviceSerial: 4 } });

    expect(calibrationRefusal(error)).toEqual({ kind: "refused", message: "Refused in English" });
  });

  it("quotes nothing from a refusal openJII itself did not send", () => {
    expect(calibrationRefusal(refusedWith(400))).toEqual({ kind: "refused", message: null });
  });

  it.each([500, 502, 503, 504, 408, 429])("reads a %i as the server failing", (status) => {
    expect(calibrationRefusal(refusedWith(status, { code: "ANY" }))).toEqual({ kind: "failed" });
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

describe("canSendAgain", () => {
  it("sends again only what the server never answered or could not carry out", () => {
    expect(canSendAgain({ kind: "unreachable" })).toBe(true);
    expect(canSendAgain({ kind: "failed" })).toBe(true);
  });

  it("holds every refusal for final, one under an unknown code included", () => {
    expect(canSendAgain({ kind: "forbidden" })).toBe(false);
    expect(canSendAgain({ kind: "refused", message: null })).toBe(false);
    expect(
      canSendAgain({
        kind: "reason",
        reason: { code: "CALIBRATION_NOT_RELEASED", details: { definitionName: "SPAD cards" } },
      }),
    ).toBe(false);
  });
});

describe("carriedRefusal", () => {
  it("reads a refusal the calibration list carries as the version route's own", () => {
    const refusal = {
      code: "FIRMWARE_OUT_OF_RANGE",
      details: {
        firmwareVersion: "1.2.0",
        ranges: [{ version: 1, minFirmwareVersion: "1.3.0", maxFirmwareVersion: null }],
      },
    };

    expect(carriedRefusal(refusal)).toEqual(calibrationRefusal(refusedWith(400, refusal)));
    expect(carriedRefusal(refusal)).toEqual({ kind: "reason", reason: refusal });
  });

  it("has no sentence for a code the phone does not know", () => {
    expect(carriedRefusal({ code: "A_LATER_CODE", details: {} })).toEqual({
      kind: "refused",
      message: null,
    });
  });
});
