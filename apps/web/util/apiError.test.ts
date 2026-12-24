import { renderHook } from "@/test/test-utils";
import { ORPCError } from "@orpc/client";
import { beforeAll, describe, it, expect, vi } from "vitest";

import { REASON_CODES, isReasonCode } from "@repo/api/shared/errors";
import { useTranslation } from "@repo/i18n";
import { createInstance } from "@repo/i18n/client";
import deCommon from "@repo/i18n/locales/de-DE/common.json";
import enCommon from "@repo/i18n/locales/en-US/common.json";
import nlCommon from "@repo/i18n/locales/nl-NL/common.json";

import { describeApiError, isRefusal, parseApiError } from "./apiError";

vi.unmock("@repo/i18n/client");

describe("parseApiError", () => {
  it("reads message from .message and app code from .data.code on an ORPCError", () => {
    const error = new ORPCError("NOT_FOUND", {
      message: "Experiment not found",
      data: { code: "EXPERIMENT_NOT_FOUND" },
    });
    expect(parseApiError(error)).toEqual({
      message: "Experiment not found",
      code: "EXPERIMENT_NOT_FOUND",
    });
  });

  it("returns the values beside the code on an ORPCError that carries them", () => {
    const details = { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" };
    const error = new ORPCError("BAD_REQUEST", {
      message: "Wrong unit",
      data: { code: "UNIT_MISMATCH", details },
    });

    expect(parseApiError(error)).toEqual({ message: "Wrong unit", code: "UNIT_MISMATCH", details });
  });

  it("returns no values on an ORPCError that carries none", () => {
    const error = new ORPCError("NOT_FOUND", {
      message: "Experiment not found",
      data: { code: "EXPERIMENT_NOT_FOUND" },
    });

    expect(parseApiError(error)?.details).toBeUndefined();
  });

  it("returns an undefined code when the ORPCError data carries no app code", () => {
    const error = new ORPCError("INTERNAL_SERVER_ERROR", { message: "Boom" });
    expect(parseApiError(error)).toEqual({ message: "Boom", code: undefined });
  });

  it("digs the real message out of an OpenAPILink-wrapped non-envelope error (.data.body)", () => {
    // OpenAPILink wraps a non-oRPC response (e.g. the auth guard's 401) like this,
    // with a generic top-level .message and the server payload under .data.body.
    const error = new ORPCError("FORBIDDEN", {
      data: {
        body: { message: "Not allowed to transfer" },
        status: 403,
        headers: {},
      },
    });
    expect(parseApiError(error)).toEqual({ message: "Not allowed to transfer" });
  });

  it("returns undefined for a wrapped error whose body has no message", () => {
    const error = new ORPCError("INTERNAL_SERVER_ERROR", {
      data: { body: { unexpected: true }, status: 500, headers: {} },
    });
    expect(parseApiError(error)).toBeUndefined();
  });

  it("returns parsed data when body has code and message", () => {
    const error = { body: { code: "NOT_FOUND", message: "Resource not found" } };
    expect(parseApiError(error)).toEqual({ code: "NOT_FOUND", message: "Resource not found" });
  });

  it("returns parsed data when body has message but no code", () => {
    const error = { body: { message: "Something went wrong" } };
    expect(parseApiError(error)).toEqual({ message: "Something went wrong" });
  });

  it("returns undefined when body has no message", () => {
    const error = { body: { code: "ERR" } };
    expect(parseApiError(error)).toBeUndefined();
  });

  it("returns undefined for non-object input", () => {
    expect(parseApiError("string error")).toBeUndefined();
    expect(parseApiError(42)).toBeUndefined();
    expect(parseApiError(null)).toBeUndefined();
    expect(parseApiError(undefined)).toBeUndefined();
  });

  it("returns undefined when error has no body property", () => {
    expect(parseApiError({ status: 500 })).toBeUndefined();
    expect(parseApiError({})).toBeUndefined();
  });

  it("returns undefined when body is not a valid shape", () => {
    expect(parseApiError({ body: "not an object" })).toBeUndefined();
    expect(parseApiError({ body: 123 })).toBeUndefined();
    expect(parseApiError({ body: null })).toBeUndefined();
  });
});
it("surfaces public protocol paths without relying on development details", () => {
  const err = new ORPCError("BAD_REQUEST", {
    message: "Invalid protocol",
    data: { code: "PROTOCOL_INVALID", issues: [{ path: "/0/pulses", rule: "multispeq.schema" }] },
  });
  expect(parseApiError(err)?.message).toBe("Invalid protocol · /0/pulses");
});

describe("describeApiError", () => {
  const serials = { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" };

  function translate() {
    return renderHook(() => useTranslation()).result.current.t;
  }

  function refusal(code: string, details?: unknown) {
    return new ORPCError("BAD_REQUEST", {
      message: "Wrong unit",
      data: { code, details },
    });
  }

  it("reads a listed code with values that parse as the code's sentence", () => {
    expect(describeApiError(refusal("UNIT_MISMATCH", serials), translate())).toEqual({
      kind: "reason",
      text: "errors.reason.UNIT_MISMATCH:A4:CF:12:AA:93:B0:a4cf12aa93b1",
    });
  });

  it("reads a listed code whose values do not parse as the server's message", () => {
    const error = refusal("UNIT_MISMATCH", { deviceSerial: "A4:CF:12:AA:93:B0" });

    expect(describeApiError(error, translate())).toEqual({ kind: "message", text: "Wrong unit" });
  });

  it("reads an unlisted code as the server's message", () => {
    const error = refusal("EXPERIMENT_INVALID_STATE", serials);

    expect(describeApiError(error, translate())).toEqual({ kind: "message", text: "Wrong unit" });
  });

  it("reads an error that is not from the API as its own message", () => {
    expect(describeApiError(new Error("Port closed"), translate())).toEqual({
      kind: "message",
      text: "Port closed",
    });
  });

  describe("in en-US", () => {
    const i18n = createInstance();

    beforeAll(async () => {
      await i18n.init({
        lng: "en-US",
        resources: { "en-US": { common: enCommon } },
        defaultNS: "common",
        interpolation: { escapeValue: false },
      });
    });

    it("puts the firmware ranges of a refusal into words, oldest version first", () => {
      const error = refusal("FIRMWARE_OUT_OF_RANGE", {
        firmwareVersion: "1.02",
        ranges: [
          { version: 2, minFirmwareVersion: "1.06", maxFirmwareVersion: null },
          { version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
        ],
      });

      expect(describeApiError(error, i18n.t).text).toBe(
        "No released version of this calibration applies to firmware 1.02. The released versions apply to 1.03 to 1.05, 1.06 and later.",
      );
    });

    it("says a unit reported no firmware, and which firmware would fit", () => {
      const error = refusal("FIRMWARE_NOT_REPORTED", {
        ranges: [{ version: 1, minFirmwareVersion: "1.06", maxFirmwareVersion: null }],
      });

      expect(describeApiError(error, i18n.t).text).toBe(
        "This unit reports no firmware version, and no released version of this calibration applies to such a unit. The released versions apply to 1.06 and later.",
      );
    });

    it("says a draft's range was changed under the run, and what it is now", () => {
      const error = refusal("DRAFT_OUT_OF_RANGE", {
        definitionName: "MiniPAR bench",
        range: { minFirmwareVersion: "1.06", maxFirmwareVersion: null },
      });

      expect(describeApiError(error, i18n.t).text).toBe(
        "The firmware range of MiniPAR bench was changed while you measured. The draft now applies to firmware 1.06 and later, which leaves this unit out, so these readings cannot be recorded.",
      );
    });

    it("names a range once however many versions share it", () => {
      const error = refusal("FIRMWARE_OUT_OF_RANGE", {
        firmwareVersion: "1.06",
        ranges: [
          { version: 1, minFirmwareVersion: null, maxFirmwareVersion: "1.05" },
          { version: 2, minFirmwareVersion: null, maxFirmwareVersion: "1.05" },
          { version: 3, minFirmwareVersion: null, maxFirmwareVersion: null },
        ],
      });

      expect(describeApiError(error, i18n.t).text).toBe(
        "No released version of this calibration applies to firmware 1.06. The released versions apply to up to 1.05, any firmware.",
      );
    });
  });
});

describe("isRefusal", () => {
  /** As the API client hands an error on: the oRPC error with the response's status. */
  function answered(status: number) {
    return Object.assign(new ORPCError("BAD_REQUEST"), { status });
  }

  it.each([400, 403, 404, 409, 422])("holds a %s for the server's answer", (status) => {
    expect(isRefusal(answered(status))).toBe(true);
  });

  it.each([401, 408, 429, 500, 502, 503])(
    "holds a %s for one that may pass next time",
    (status) => {
      expect(isRefusal(answered(status))).toBe(false);
    },
  );

  it("does not take a lost connection for an answer", () => {
    expect(isRefusal(new TypeError("Failed to fetch"))).toBe(false);
  });
});

describe("reason code sentences", () => {
  const bundles = { "en-US": enCommon, "nl-NL": nlCommon, "de-DE": deCommon };

  // nl-NL is switched off in the i18n config but its bundles are kept complete.
  it.each(Object.entries(bundles))("has a sentence for every listed code in %s", (_, bundle) => {
    for (const code of Object.keys(REASON_CODES).filter(isReasonCode)) {
      const sentence = bundle.errors.reason[code];

      // A value may carry a format, as a list of ranges does.
      for (const field of Object.keys(REASON_CODES[code].shape)) {
        expect(sentence).toMatch(new RegExp(`\\{\\{${field}(, [^}]+)?\\}\\}`));
      }
    }
  });
});
