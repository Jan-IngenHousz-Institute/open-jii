import { orpcClient } from "@/lib/orpc";
import { server } from "@/test/msw/server";
import { renderHook } from "@/test/test-utils";
import { ORPCError } from "@orpc/client";
import { HttpResponse, delay, http } from "msw";
import { beforeAll, describe, it, expect, vi } from "vitest";

import { FIT_VALUE_CHECKS, REASON_CODES, isReasonCode } from "@repo/api/shared/errors";
import { useTranslation } from "@repo/i18n";
import { createInstance } from "@repo/i18n/client";
import deCommon from "@repo/i18n/locales/de-DE/common.json";
import enCommon from "@repo/i18n/locales/en-US/common.json";
import nlCommon from "@repo/i18n/locales/nl-NL/common.json";

import {
  describeApiError,
  describeOutputSchemaChecks,
  describeReason,
  describeRowError,
  isRefusal,
  parseApiError,
} from "./apiError";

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
    expect(describeApiError(refusal("UNIT_MISMATCH", serials), translate(), "en-US")).toEqual({
      kind: "reason",
      code: "UNIT_MISMATCH",
      text: "errors.reason.UNIT_MISMATCH:A4:CF:12:AA:93:B0:a4cf12aa93b1",
    });
  });

  it("prints a time among the values the way the page prints times", () => {
    const supersededAt = "2026-09-02T08:00:00.000Z";
    const error = refusal("CALIBRATION_SUPERSEDED", { supersededAt });

    expect(describeApiError(error, translate(), "de-DE")).toEqual({
      kind: "reason",
      code: "CALIBRATION_SUPERSEDED",
      text: `errors.reason.CALIBRATION_SUPERSEDED:${new Date(supersededAt).toLocaleString("de-DE")}`,
    });
  });

  it("reads a bench reference refusal as its sentence with the device serial", () => {
    const error = refusal("BENCH_REFERENCE", { deviceSerial: "A4:CF:12:AA:93:B0" });

    expect(describeApiError(error, translate(), "en-US")).toEqual({
      kind: "reason",
      code: "BENCH_REFERENCE",
      text: "errors.reason.BENCH_REFERENCE:A4:CF:12:AA:93:B0",
    });
  });
  it("reads a listed code whose values do not parse as the server's message", () => {
    const error = refusal("UNIT_MISMATCH", { deviceSerial: "A4:CF:12:AA:93:B0" });

    expect(describeApiError(error, translate(), "en-US")).toEqual({
      kind: "message",
      text: "Wrong unit",
    });
  });

  it("reads an unlisted code as the server's message", () => {
    const error = refusal("EXPERIMENT_INVALID_STATE", serials);

    expect(describeApiError(error, translate(), "en-US")).toEqual({
      kind: "message",
      text: "Wrong unit",
    });
  });

  describe("for a call that got no answer", () => {
    const DEVICE_ID = "3f0c1a9e-5a53-4a86-9f5e-0d7c2b1e4a10";
    const unreachable = { kind: "unreachable", text: "errors.unreachable" };

    async function failureOf(call: Promise<unknown>): Promise<unknown> {
      return call.then(
        () => undefined,
        (error: unknown) => error,
      );
    }

    it("says openJII could not be reached when the network is lost", async () => {
      server.use(http.get("*/devices/:deviceId", () => HttpResponse.error()));

      const error = await failureOf(orpcClient.iot.getIotDevice({ deviceId: DEVICE_ID }));

      expect(error).toBeInstanceOf(Error);
      expect(describeApiError(error, translate(), "en-US")).toEqual(unreachable);
      expect(isRefusal(error)).toBe(false);
    });

    it("says the same when the call ran out of time", async () => {
      server.use(
        http.get("*/devices/:deviceId", async () => {
          await delay("infinite");
        }),
      );

      const signal = AbortSignal.timeout(10);
      const error = await failureOf(
        orpcClient.iot.getIotDevice({ deviceId: DEVICE_ID }, { signal }),
      );

      expect(error).toHaveProperty("name", "TimeoutError");
      expect(describeApiError(error, translate(), "en-US")).toEqual(unreachable);
      expect(isRefusal(error)).toBe(false);
    });

    it("does not say it of a gateway's answer, which carries no message to read", async () => {
      server.use(
        http.get("*/devices/:deviceId", () => HttpResponse.text("Bad gateway", { status: 502 })),
      );

      const error = await failureOf(orpcClient.iot.getIotDevice({ deviceId: DEVICE_ID }));

      expect(describeApiError(error, translate(), "en-US").kind).toBe("message");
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

      expect(describeApiError(error, i18n.t, "en-US").text).toBe(
        "No released version of this calibration applies to firmware 1.02. The released versions apply to 1.03 to 1.05, 1.06 and later.",
      );
    });

    it("says a unit reported no firmware, and which firmware would fit", () => {
      const error = refusal("FIRMWARE_NOT_REPORTED", {
        ranges: [{ version: 1, minFirmwareVersion: "1.06", maxFirmwareVersion: null }],
      });

      expect(describeApiError(error, i18n.t, "en-US").text).toBe(
        "This unit reports no firmware version, and no released version of this calibration applies to such a unit. The released versions apply to 1.06 and later.",
      );
    });

    it("says a draft's range was changed under the run, and what it is now", () => {
      const error = refusal("DRAFT_OUT_OF_RANGE", {
        definitionName: "MiniPAR bench",
        range: { minFirmwareVersion: "1.06", maxFirmwareVersion: null },
      });

      expect(describeApiError(error, i18n.t, "en-US").text).toBe(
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

      expect(describeApiError(error, i18n.t, "en-US").text).toBe(
        "No released version of this calibration applies to firmware 1.06. The released versions apply to up to 1.05, any firmware.",
      );
    });
  });
});

describe("describeRowError", () => {
  function translate() {
    return renderHook(() => useTranslation()).result.current.t;
  }

  it("reads a row's listed reason with values that parse as the code's sentence", () => {
    const reason = { code: "FAMILY_NEVER_CONNECTS", details: { productName: "MiniPAR" } };

    expect(describeRowError("Never connects", reason, translate(), "en-US")).toEqual({
      kind: "reason",
      code: "FAMILY_NEVER_CONNECTS",
      text: "errors.reason.FAMILY_NEVER_CONNECTS:MiniPAR",
    });
  });

  it("reads a row without a reason, or with values that do not parse, as its message", () => {
    const unparsed = { code: "FAMILY_NEVER_CONNECTS", details: {} };

    expect(describeRowError("boom", null, translate(), "en-US")).toEqual({
      kind: "message",
      text: "boom",
    });
    expect(describeRowError("boom", unparsed, translate(), "en-US")).toEqual({
      kind: "message",
      text: "boom",
    });
  });
});

describe("describeReason", () => {
  function translate() {
    return renderHook(() => useTranslation()).result.current.t;
  }

  it("reads a code's values as its sentence", () => {
    expect(
      describeReason("NO_FIRMWARE_FOR_FAMILY", { family: "multispeq" }, translate(), "en-US"),
    ).toBe("errors.reason.NO_FIRMWARE_FOR_FAMILY:multispeq");
  });

  // The bench raises a reason code of its own when a unit reads back another name.
  it("reads a code the bench raised as the code's sentence", () => {
    const names = { registeredName: "Ambit 07", unitName: "Ambit 0" };

    expect(describeReason("UNIT_NAME_MISMATCH", names, translate(), "en-US")).toBe(
      "errors.reason.UNIT_NAME_MISMATCH:Ambit 07:Ambit 0",
    );
  });

  it("has no sentence for an unlisted code, or for values the code does not declare", () => {
    expect(describeReason("BAD_REQUEST", {}, translate(), "en-US")).toBeNull();
    expect(
      describeReason("UNIT_NAME_MISMATCH", { registeredName: "Ambit 07" }, translate(), "en-US"),
    ).toBeNull();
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

      // A list of checks reads as a sentence per check, not inside the heading's sentence.
      const fields = Object.keys(REASON_CODES[code].shape).filter((field) => field !== "checks");
      // A value may carry a format, as a list of ranges does.
      for (const field of fields) {
        expect(sentence).toMatch(new RegExp(`\\{\\{${field}(, [^}]+)?\\}\\}`));
      }
    }
  });
});

describe("sentences for a write that must be done again", () => {
  it.each(["FLASH_WRITE_FAILED", "FLASH_VERIFY_MISMATCH"] as const)(
    "tells a German reader to write to the unit in %s, not to describe it",
    (code) => {
      const sentence = deCommon.errors.reason[code];

      expect(sentence).toMatch(
        /Schreiben Sie erneut (darauf|auf das Exemplar), bevor Sie es verwenden\./,
      );
      expect(sentence).not.toContain("Beschreiben Sie");
    },
  );
});

describe("sentences for a release worth downloading again", () => {
  // "Start over" is the button that discards a held settings image.
  it.each([
    ["en-US", enCommon, "Try again to download", /start (again|over)/i],
    ["nl-NL", nlCommon, "Probeer het opnieuw om", /begin opnieuw/i],
    ["de-DE", deCommon, "Versuchen Sie es erneut", /starten sie erneut|neu beginnen/i],
  ] as const)("asks to try again, not to start over, in %s", (_, bundle, tryAgain, startOver) => {
    for (const code of ["RELEASE_IMAGE_DAMAGED", "RELEASE_SIGNATURE_INVALID"] as const) {
      const sentence = bundle.errors.reason[code];

      expect(sentence).toContain(tryAgain);
      expect(sentence).not.toMatch(startOver);
    }
  });
});

describe("sentences for a value the fit could not compute", () => {
  const bundles = { "en-US": enCommon, "nl-NL": nlCommon, "de-DE": deCommon };

  it.each(Object.entries(bundles))("reads every value check whole in %s", (_, bundle) => {
    for (const code of FIT_VALUE_CHECKS) {
      const sentence = bundle.errors.reasonNotComputed[code];

      expect(sentence).toBeTruthy();
      expect(sentence).not.toContain("{{value}}");
    }
  });
});

describe("describeReason", () => {
  function translate() {
    return renderHook(() => useTranslation()).result.current.t;
  }

  it("prints a number to six significant digits", () => {
    const values = { coefficient: "slope", value: 24.50000001, min: 0.1, max: 10 };

    expect(describeReason("FIT_COEFFICIENT_OUT_OF_RANGE", values, translate(), "en-US")).toBe(
      "errors.reason.FIT_COEFFICIENT_OUT_OF_RANGE:slope:24.5:0.1:10",
    );
  });

  it("prints an unbounded side of a range as infinity", () => {
    const values = { coefficient: "intercept", value: 120, min: null, max: 5 };

    expect(describeReason("FIT_COEFFICIENT_OUT_OF_RANGE", values, translate(), "en-US")).toBe(
      "errors.reason.FIT_COEFFICIENT_OUT_OF_RANGE:intercept:120:-∞:5",
    );
  });

  it("reads a value the fit could not compute as a sentence of its own", () => {
    const r2 = { value: null, min: 0.99 };
    const slope = { coefficient: "slope", value: null, min: 0.1, max: 10 };

    expect(describeReason("FIT_R2_BELOW_MIN", r2, translate(), "en-US")).toBe(
      "errors.reasonNotComputed.FIT_R2_BELOW_MIN:0.99",
    );
    expect(describeReason("FIT_COEFFICIENT_OUT_OF_RANGE", slope, translate(), "en-US")).toBe(
      "errors.reasonNotComputed.FIT_COEFFICIENT_OUT_OF_RANGE:slope:0.1:10",
    );
  });

  it("prints a whole number exactly beside a bound one apart", () => {
    const values = { coefficient: "baseline.channels[2]", value: 16_777_216, max: 16_777_215 };

    expect(describeReason("COEFFICIENT_ABOVE_MAX", values, translate(), "en-US")).toBe(
      "errors.reason.COEFFICIENT_ABOVE_MAX:baseline.channels[2]:16777216:16777215",
    );
  });

  it("gives nothing for an unlisted code or values that do not parse", () => {
    expect(describeReason("R_SQUARED_LOW", { value: 0.9 }, translate(), "en-US")).toBeNull();
    expect(describeReason("FIT_R2_BELOW_MIN", { value: "low" }, translate(), "en-US")).toBeNull();
  });
});

describe("describeOutputSchemaChecks", () => {
  function translate() {
    return renderHook(() => useTranslation()).result.current.t;
  }

  function schemaRefusal() {
    return new ORPCError("BAD_REQUEST", {
      message: "Run blocks fail the output schema",
      data: {
        code: "OUTPUT_SCHEMA_FAILED",
        details: {
          checks: [
            {
              code: "COEFFICIENT_ABOVE_MAX",
              values: { coefficient: "par.slope", value: 24.5, max: 10 },
            },
            { code: "SCHEMA_BLOCK_MISSING", values: { block: "spec" } },
          ],
        },
      },
    });
  }

  it("reads each check of an output schema refusal as its sentence", () => {
    expect(describeOutputSchemaChecks(schemaRefusal(), translate(), "en-US")).toEqual([
      "errors.reason.COEFFICIENT_ABOVE_MAX:par.slope:24.5:10",
      "errors.reason.SCHEMA_BLOCK_MISSING:spec",
    ]);
  });

  it.each([
    [
      "nl-NL",
      nlCommon,
      {
        refusal: "De berekende coëfficiënten voldoen niet aan het uitvoerschema van de kalibratie.",
        checks: [
          "Coëfficiënt par.slope is 24.5 en ligt boven het toegestane maximum van 10.",
          "Blok spec is verplicht volgens het uitvoerschema, maar ontbreekt.",
        ],
      },
    ],
    [
      "de-DE",
      deCommon,
      {
        refusal: "Die berechneten Koeffizienten erfüllen das Ausgabeschema der Kalibrierung nicht.",
        checks: [
          "Koeffizient par.slope ist 24.5 und liegt über dem zulässigen Maximum von 10.",
          "Block spec ist laut Ausgabeschema erforderlich, fehlt aber.",
        ],
      },
    ],
  ])(
    "reads a refused approval in %s, with the values the server sent",
    async (locale, common, expected) => {
      const i18n = createInstance();
      await i18n.init({
        lng: locale,
        resources: { [locale]: { common } },
        defaultNS: "common",
        interpolation: { escapeValue: false },
      });

      expect(describeApiError(schemaRefusal(), i18n.t, locale).text).toBe(expected.refusal);
      expect(describeOutputSchemaChecks(schemaRefusal(), i18n.t, locale)).toEqual(expected.checks);
    },
  );

  it("gives nothing for any other refusal", () => {
    const error = new ORPCError("FORBIDDEN", { message: "No", data: { code: "FORBIDDEN" } });

    expect(describeOutputSchemaChecks(error, translate(), "en-US")).toEqual([]);
  });
});
