import { renderHook } from "@testing-library/react";
import i18next from "i18next";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { FitCheck } from "~/features/calibration/domain/block-reasons";
import enUS from "~/shared/i18n/locales/en-US/calibration.json";
import nlNL from "~/shared/i18n/locales/nl-NL/calibration.json";

import { useCheckSentence } from "./use-check-sentence";

const state = vi.hoisted(() => ({ language: "en-US" }));
const translator = i18next.createInstance();

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: translator.getFixedT(state.language, "calibration") }),
}));

beforeAll(async () => {
  await translator.init({
    resources: { "en-US": { calibration: enUS }, "nl-NL": { calibration: nlNL } },
    lng: "en-US",
    interpolation: { escapeValue: false },
  });
});

function sentenceOf(check: FitCheck, language: string): string {
  state.language = language;
  return renderHook(() => useCheckSentence()).result.current(check);
}

const CHECKS: [FitCheck, string[]][] = [
  [{ code: "FIT_TOO_FEW_POINTS", values: { points: 2, required: 3 } }, ["2", "3"]],
  [{ code: "FIT_NOT_FINITE", values: {} }, []],
  [{ code: "FIT_NEGATIVE", values: {} }, []],
  [{ code: "FIT_NO_SPAN", values: {} }, []],
  [{ code: "FIT_DEVICE_NOT_MONOTONIC", values: {} }, []],
  [{ code: "FIT_REFERENCE_NOT_MONOTONIC", values: {} }, []],
  [{ code: "FIT_COLLINEAR", values: {} }, []],
  [{ code: "FIT_ILL_CONDITIONED", values: { value: 1234567, max: 1000 } }, ["1234567", "1000"]],
  [
    {
      code: "FIT_COEFFICIENT_OUT_OF_RANGE",
      values: { coefficient: "slope", value: 24.50000001, min: null, max: 10 },
    },
    ["slope", "24.5", "-∞", "10"],
  ],
  [{ code: "FIT_R2_BELOW_MIN", values: { value: 0.95, min: 0.99 } }, ["0.95", "0.99"]],
  [{ code: "FIT_NRMSE_ABOVE_MAX", values: { value: 0.08, max: 0.05 } }, ["0.08", "0.05"]],
  [{ code: "FIT_RESIDUAL_ABOVE_MAX", values: { value: 0.2, max: 0.1 } }, ["0.2", "0.1"]],
  [{ code: "FIT_INTERCEPT_ABOVE_MAX", values: { value: 0.07, max: 0.05 } }, ["0.07", "0.05"]],
];

const NOT_COMPUTED: FitCheck[] = [
  { code: "FIT_ILL_CONDITIONED", values: { value: null, max: 1000 } },
  {
    code: "FIT_COEFFICIENT_OUT_OF_RANGE",
    values: { coefficient: "slope", value: null, min: 0.1, max: 10 },
  },
  { code: "FIT_R2_BELOW_MIN", values: { value: null, min: 0.99 } },
  { code: "FIT_NRMSE_ABOVE_MAX", values: { value: null, max: 0.05 } },
  { code: "FIT_RESIDUAL_ABOVE_MAX", values: { value: null, max: 0.1 } },
  { code: "FIT_INTERCEPT_ABOVE_MAX", values: { value: null, max: 0.05 } },
];

describe("useCheckSentence", () => {
  it.each(CHECKS)("words $code in both languages, with what the fit found", (check, shown) => {
    const english = sentenceOf(check, "en-US");
    const dutch = sentenceOf(check, "nl-NL");

    for (const sentence of [english, dutch]) {
      expect(sentence).not.toMatch(/\{\{|^check\./);
      for (const value of shown) expect(sentence).toContain(value);
    }
    expect(dutch).not.toBe(english);
  });

  it.each(NOT_COMPUTED)("says that $code could not be computed, with no gap", (check) => {
    expect(sentenceOf(check, "en-US")).toMatch(/could not be computed\.$/);
    expect(sentenceOf(check, "nl-NL")).toMatch(/kon niet worden berekend\.$/);
  });
});
