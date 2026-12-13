import { expect, it } from "vitest";

import { eventValue } from "./proposal-event.ts";

it("keeps labels and zero quantities while refusing structured values in proposal history", () => {
  expect(eventValue("Ready")).toBe("Ready");
  expect(eventValue(0)).toBe("0");
  for (const invalid of [{ note: "hidden" }, ["hidden"], null, undefined])
    expect(eventValue(invalid)).toBe("unavailable");
});
