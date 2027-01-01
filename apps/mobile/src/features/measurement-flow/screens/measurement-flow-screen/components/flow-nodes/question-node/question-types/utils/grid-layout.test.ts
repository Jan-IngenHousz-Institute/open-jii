import { describe, expect, it } from "vitest";

import { calculateGridLayout, GRID_CHAR_THRESHOLD, GRID_GAP } from "./grid-layout";

const AVAILABLE_WIDTH = 360 - 44; // the 22px side margin, twice
const letters = (count: number) => Array.from({ length: count }, (_, i) => `${i + 1}`);

const PHONE = { width: 360, height: 800, fontScale: 1 };

describe("calculateGridLayout", () => {
  it("puts answers under each other as long as all of them fit", () => {
    expect(calculateGridLayout(letters(7), PHONE)).toEqual({
      layout: "rows",
      columns: 1,
      buttonWidth: AVAILABLE_WIDTH,
    });
    expect(calculateGridLayout(letters(8), PHONE).layout).toBe("grid");
  });

  it("goes to a grid sooner on a small phone, but never below five answers", () => {
    const small = { ...PHONE, height: 480 };
    expect(calculateGridLayout(letters(4), small).layout).toBe("rows");
    expect(calculateGridLayout(letters(5), small).layout).toBe("grid");
  });

  it("puts three very short answers side by side", () => {
    const layout = calculateGridLayout(letters(12), PHONE);
    expect(layout.columns).toBe(3);
    expect(layout.buttonWidth).toBeCloseTo((AVAILABLE_WIDTH - 2 * GRID_GAP) / 3);
  });

  it("gives longer words two columns instead of three", () => {
    expect(calculateGridLayout([...letters(9), "Light green"], PHONE)).toMatchObject({
      layout: "grid",
      columns: 2,
    });
  });

  it("keeps long answers in rows, however many there are", () => {
    const atLimit = "x".repeat(GRID_CHAR_THRESHOLD);
    expect(calculateGridLayout([...letters(20), atLimit], PHONE).layout).toBe("grid");
    expect(calculateGridLayout([...letters(20), `${atLimit}x`], PHONE).layout).toBe("rows");
  });

  it("counts large system text as longer text", () => {
    const largeText = { ...PHONE, fontScale: 2 };
    expect(calculateGridLayout([...letters(9), "Dark green"], largeText).layout).toBe("rows");
    expect(calculateGridLayout(letters(10), largeText).layout).toBe("grid");
  });
});
