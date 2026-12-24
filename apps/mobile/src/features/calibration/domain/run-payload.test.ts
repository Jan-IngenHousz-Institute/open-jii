import { describe, expect, it } from "vitest";

import { toRunPayload } from "./run-payload";

describe("toRunPayload", () => {
  it("keeps every series and row, leaving out the cells the contract has no room for", () => {
    expect(
      toRunPayload({
        dark: [{ par_raw: 0.4, note: null }],
        lit: [{ par_raw: 148.2 }, { par_raw: 151.0 }],
      }),
    ).toEqual({
      dark: [{ par_raw: 0.4 }],
      lit: [{ par_raw: 148.2 }, { par_raw: 151.0 }],
    });
  });
});
