import { renderHook } from "@testing-library/react";
import i18next from "i18next";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { canSendAgain } from "~/features/calibration/domain/calibration-refusal";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import enUS from "~/shared/i18n/locales/en-US/calibration.json";
import nlNL from "~/shared/i18n/locales/nl-NL/calibration.json";

import { useRefusalSentence } from "./use-refusal-sentence";

const state = vi.hoisted(() => ({ language: "en-US" }));
const translator = i18next.createInstance();

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: translator.getFixedT(state.language, "calibration"),
    i18n: { language: state.language },
  }),
}));

beforeAll(async () => {
  await translator.init({
    resources: { "en-US": { calibration: enUS }, "nl-NL": { calibration: nlNL } },
    lng: "en-US",
    interpolation: { escapeValue: false },
  });
});

const REFUSALS: [string, CalibrationRefusal, string[]][] = [
  [
    "UNIT_MISMATCH",
    {
      kind: "reason",
      reason: {
        code: "UNIT_MISMATCH",
        details: { deviceSerial: "A0:B1:C2:D3:E4:F5", reportedSerial: "A0:B1:C2:D3:E4:F6" },
      },
    },
    ["A0:B1:C2:D3:E4:F5", "A0:B1:C2:D3:E4:F6"],
  ],
  [
    "CALIBRATION_SUPERSEDED",
    {
      kind: "reason",
      reason: {
        code: "CALIBRATION_SUPERSEDED",
        details: { supersededAt: "2026-12-01T10:30:00.000Z" },
      },
    },
    ["2026"],
  ],
  [
    "TEST_RUN_NOT_APPROVABLE",
    {
      kind: "reason",
      reason: { code: "TEST_RUN_NOT_APPROVABLE", details: { definitionName: "SPAD cards" } },
    },
    ["SPAD cards"],
  ],
  [
    "FIRMWARE_OUT_OF_RANGE",
    {
      kind: "reason",
      reason: {
        code: "FIRMWARE_OUT_OF_RANGE",
        details: {
          firmwareVersion: "1.2.0",
          ranges: [
            { version: 2, minFirmwareVersion: "2.3.0", maxFirmwareVersion: null },
            { version: 1, minFirmwareVersion: "1.3.0", maxFirmwareVersion: "2.0.0" },
          ],
        },
      },
    },
    ["1.2.0", "1.3.0", "2.0.0", "2.3.0"],
  ],
  [
    "FIRMWARE_NOT_REPORTED",
    {
      kind: "reason",
      reason: {
        code: "FIRMWARE_NOT_REPORTED",
        details: {
          ranges: [{ version: 1, minFirmwareVersion: "1.3.0", maxFirmwareVersion: null }],
        },
      },
    },
    ["1.3.0"],
  ],
  [
    "CALIBRATION_NOT_RELEASED",
    {
      kind: "reason",
      reason: { code: "CALIBRATION_NOT_RELEASED", details: { definitionName: "SPAD cards" } },
    },
    ["SPAD cards"],
  ],
  [
    "BENCH_REFERENCE",
    {
      kind: "reason",
      reason: { code: "BENCH_REFERENCE", details: { deviceSerial: "A4:CF:12:6B:3E:01" } },
    },
    ["A4:CF:12:6B:3E:01"],
  ],
  ["forbidden", { kind: "forbidden" }, []],
  [
    "a refusal under a code the phone does not know",
    { kind: "refused", message: 'Device "MP-07" is on another bench' },
    ['Device "MP-07" is on another bench'],
  ],
  ["a refusal without a sentence", { kind: "refused", message: null }, []],
  ["unreachable", { kind: "unreachable" }, []],
  ["failed", { kind: "failed" }, []],
];

describe.each(["en-US", "nl-NL"])("useRefusalSentence in %s", (language) => {
  it.each(REFUSALS)("words %s as its own sentence with its values", (code, refusal, values) => {
    state.language = language;
    const { result } = renderHook(() => useRefusalSentence());

    const sentence = result.current(refusal);

    expect(sentence).not.toContain("refusal.");
    expect(sentence).not.toContain("{{");
    for (const value of values) {
      expect(sentence).toContain(value);
    }
  });
});

describe("useRefusalSentence on firmware outside every range", () => {
  it("names each released range in words, oldest version first", () => {
    state.language = "en-US";
    const { result } = renderHook(() => useRefusalSentence());
    const refusal = REFUSALS.find(([code]) => code === "FIRMWARE_OUT_OF_RANGE")?.[1];
    if (refusal === undefined) throw new Error("No firmware refusal");

    expect(result.current(refusal)).toBe(
      "No released version of this calibration applies to firmware 1.2.0. The released versions apply to 1.3.0 to 2.0.0, 2.3.0 and later.",
    );
  });
});

describe("useRefusalSentence on a refusal that stands", () => {
  const tryAgain = { "en-US": /try again/i, "nl-NL": /probeer/i };

  it.each(REFUSALS.filter(([, refusal]) => !canSendAgain(refusal)))(
    "never asks to try %s again",
    (_, refusal) => {
      for (const [language, retry] of Object.entries(tryAgain)) {
        state.language = language;
        const { result } = renderHook(() => useRefusalSentence());

        expect(result.current(refusal)).not.toMatch(retry);
      }
    },
  );
});

describe("the two locales", () => {
  it("word every refusal differently, so neither is a copy of the other", () => {
    const dutch = new Map(Object.entries(nlNL.refusal));
    for (const [code, english] of Object.entries(enUS.refusal)) {
      expect(dutch.get(code)).toBeDefined();
      expect(dutch.get(code)).not.toBe(english);
    }
  });
});
