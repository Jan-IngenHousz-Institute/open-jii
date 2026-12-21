import { createHash } from "node:crypto";

import { digest } from "./digest";

it("hashes nested keys in UTF-16 order and keeps array order significant", () => {
  const value = [{ "2": "two", "10": "ten", note: undefined }, "🌱"];
  expect(digest(value)).toBe(
    createHash("sha256").update('[{"10":"ten","2":"two"},"🌱"]').digest("hex"),
  );
  expect(digest([...value].reverse())).not.toBe(digest(value));
});

it.each([Number.NaN, Infinity, -Infinity, "\udc00"])(
  "rejects invalid nested values without revealing their contents",
  (value) => {
    expect(() => digest({ cells: [{ private: value }] })).toThrow(
      "Invalid input at cells. Use valid Unicode and finite numbers.",
    );
  },
);
