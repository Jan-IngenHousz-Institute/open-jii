import { failureKind } from "./failure-kind";
import { AppError } from "./fp-utils";

const ADDRESS = "amara@knust.edu.gh";

describe("failureKind", () => {
  it.each([
    [
      "an AppError, by its code",
      AppError.internal(`Failed query: params: ${ADDRESS}`),
      "INTERNAL_ERROR",
    ],
    [
      "an error with a string code, by that code",
      Object.assign(new Error(`rejected ${ADDRESS}`), { code: "ECONNRESET" }),
      "ECONNRESET",
    ],
    ["any other error, by its name", new TypeError(`no recipient ${ADDRESS}`), "TypeError"],
    [
      "an error whose code is not a string, by its name",
      Object.assign(new Error(ADDRESS), { code: 42 }),
      "Error",
    ],
    ["anything else as unknown", ADDRESS, "unknown"],
  ])("names %s", (_case, error, kind) => {
    expect(failureKind(error)).toBe(kind);
  });
});
