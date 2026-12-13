import { expect, it } from "vitest";

import { termsLoginReturn, termsReturnSearch } from "./terms-return.ts";

it("keeps the ordinary terms path and dashboard destination without a return parameter", () => {
  expect(termsReturnSearch.parse({})).toEqual({ redirect: "/dashboard" });
  expect(termsLoginReturn("/")).toBe("/terms");
});
it("preserves a safe opaque label return through sign-in and terms acceptance", () => {
  const target = "/l/S0123ABYZ";
  expect(termsReturnSearch.parse({ redirect: "/%09/x" })).toEqual({
    redirect: "/%09/x",
  });
  expect(termsReturnSearch.parse({ redirect: target })).toEqual({
    redirect: target,
  });
  expect(
    new URL(termsLoginReturn(target), "https://equipment.openjii.org").searchParams.get("redirect"),
  ).toBe(target);
});
it("refuses external, protocol-relative and malformed return targets", () => {
  for (const redirect of [
    "https://evil.invalid/",
    "//evil.invalid/",
    "/\\evil.invalid",
    "/\t/evil.invalid",
    "/\u0000/evil.invalid",
    "/ /evil.invalid",
    "/\nLocation: evil",
    "%2F%2Fevil.invalid",
    { path: "/seeds" },
  ]) {
    expect(termsReturnSearch.parse({ redirect })).toEqual({
      redirect: "/dashboard",
    });
    if (typeof redirect === "string") expect(termsLoginReturn(redirect)).toBe("/terms");
  }
});
