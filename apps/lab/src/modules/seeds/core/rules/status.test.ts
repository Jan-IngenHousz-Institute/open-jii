import { expect, it } from "vitest";

import { deriveSeedLotStock } from "./status.ts";

it("keeps unknown stock distinct from known empty stock", () => {
  const defaults = { grams: "1", seeds: "10" };
  expect(deriveSeedLotStock([{ stockUnit: "grams", balance: null }], null, defaults)).toMatchObject(
    { balance: null, attention: "unknown", unit: "grams" },
  );
  expect(
    deriveSeedLotStock([{ stockUnit: "grams", balance: "0.000" }], null, defaults),
  ).toMatchObject({ balance: "0", attention: "used_up", unit: "grams" });
});

it("uses the matching unit default or lot override at the exact low boundary", () => {
  const defaults = { grams: "0.3", seeds: "10" };
  expect(
    deriveSeedLotStock([{ stockUnit: "grams", balance: "0.300" }], null, defaults).attention,
  ).toBe("low");
  expect(
    deriveSeedLotStock([{ stockUnit: "grams", balance: "0.301" }], null, defaults).attention,
  ).toBe("normal");
  expect(
    deriveSeedLotStock([{ stockUnit: "seeds", balance: "10.000" }], null, defaults),
  ).toMatchObject({
    attention: "low",
    threshold: "10",
    thresholdSource: "collection",
  });
  expect(
    deriveSeedLotStock([{ stockUnit: "seeds", balance: "5.000" }], "4.000", defaults),
  ).toMatchObject({
    attention: "normal",
    threshold: "4",
    thresholdSource: "lot",
  });
  expect(
    deriveSeedLotStock([{ stockUnit: "grams", balance: "1.000" }], null, {
      grams: null,
      seeds: "10",
    }),
  ).toMatchObject({
    attention: "normal",
    threshold: null,
    thresholdSource: "none",
  });
});

it("totals only one common unit and leaves incomplete or mixed lots unknown", () => {
  const defaults = { grams: "0.3", seeds: "10" };
  expect(
    deriveSeedLotStock(
      [
        { stockUnit: "grams", balance: "0.100" },
        { stockUnit: "grams", balance: "0.200" },
      ],
      null,
      defaults,
    ),
  ).toMatchObject({ balance: "0.3", attention: "low" });
  expect(
    deriveSeedLotStock(
      [
        { stockUnit: "grams", balance: "0.1" },
        { stockUnit: "grams", balance: null },
      ],
      null,
      defaults,
    ),
  ).toMatchObject({
    balance: null,
    attention: "unknown",
    thresholdEditable: true,
  });
  expect(
    deriveSeedLotStock(
      [
        { stockUnit: "grams", balance: "0" },
        { stockUnit: "seeds", balance: "0" },
      ],
      null,
      defaults,
    ),
  ).toMatchObject({
    balance: null,
    attention: "unknown",
    unit: null,
    thresholdEditable: false,
    unknownReason: "mixed_units",
  });
  expect(deriveSeedLotStock([], null, defaults)).toMatchObject({
    balance: null,
    attention: "unknown",
    thresholdEditable: false,
  });
  expect(
    deriveSeedLotStock(
      [
        { stockUnit: "grams", balance: "99999999999999999.999" },
        { stockUnit: "grams", balance: "0.001" },
      ],
      null,
      defaults,
    ),
  ).toMatchObject({ balance: "100000000000000000", attention: "normal" });
});
