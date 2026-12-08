import { describe, expect, it } from "vitest";

import deAccount from "@repo/i18n/locales/de-DE/account.json";
import enAccount from "@repo/i18n/locales/en-US/account.json";
import nlAccount from "@repo/i18n/locales/nl-NL/account.json";

import { changeEmailErrorKey } from "./change-email-error";

const CASES = [
  [{ code: "INVALID_OTP", status: 400 }, "changeEmail.errorWrongCode"],
  [{ code: "OTP_EXPIRED", status: 400 }, "changeEmail.errorExpired"],
  [{ code: "TOO_MANY_ATTEMPTS", status: 403 }, "changeEmail.errorTooManyCodes"],
  [{ status: 429 }, "changeEmail.errorTooManyRequests"],
  [{ code: "INVALID_EMAIL", status: 400 }, "changeEmail.errorGeneric"],
  [{ status: 500 }, "changeEmail.errorGeneric"],
] as const;

describe("changeEmailErrorKey", () => {
  it.each(CASES)("maps %o to %s", (error, key) => {
    expect(changeEmailErrorKey(error)).toBe(key);
  });

  // The keys reach `t` through a variable, which the literal-key guard cannot see.
  it.each([
    ["en-US", enAccount],
    ["nl-NL", nlAccount],
    ["de-DE", deAccount],
  ])("names a %s string for every key", (_locale, bundle) => {
    for (const [, key] of CASES) {
      expect(bundle).toHaveProperty(key, expect.stringMatching(/\S/));
    }
  });
});
