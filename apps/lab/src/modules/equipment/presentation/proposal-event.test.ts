import { expect, it } from "vitest";

import { eventValue, returnDateExtension } from "./proposal-event.ts";

it("keeps labels and zero quantities while refusing structured values in proposal history", () => {
  expect(eventValue("Ready")).toBe("Ready");
  expect(eventValue(0)).toBe("0");
  for (const invalid of [{ note: "hidden" }, ["hidden"], null, undefined])
    expect(eventValue(invalid)).toBe("unavailable");
});

it.each([
  [null, "no return date"],
  ["2026-03-01T12:00:00.000Z", "2026-03-01T12:00:00.000Z"],
  [undefined, "unavailable"],
])("describes a return date extension with a previous date of %s", (before, previous) => {
  expect(returnDateExtension(before, "2026-03-12T12:00:00.000Z", "More fieldwork")).toBe(
    `Return date extended from ${previous} to 2026-03-12T12:00:00.000Z: More fieldwork`,
  );
});
