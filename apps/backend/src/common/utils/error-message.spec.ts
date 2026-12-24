import { getErrorMessage } from "./error-message";

describe("getErrorMessage", () => {
  it.each([
    ["the message", new Error("Access Denied"), "Access Denied"],
    [
      "the message before the code",
      Object.assign(new Error("Access Denied"), { code: "E1" }),
      "Access Denied",
    ],
    [
      "the code when the message is empty",
      Object.assign(new AggregateError([]), { code: "ECONNREFUSED" }),
      "ECONNREFUSED",
    ],
    ["the name when there is neither", new TypeError(), "TypeError"],
    ["a fixed text for anything but an error", "boom", "Unknown error"],
  ])("answers %s", (_, error, expected) => {
    expect(getErrorMessage(error)).toBe(expected);
  });
});
