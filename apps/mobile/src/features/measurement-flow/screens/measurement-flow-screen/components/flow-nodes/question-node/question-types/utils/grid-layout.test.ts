import { beforeEach, describe, expect, it, vi } from "vitest";

import { calculateGridLayout, GRID_CHAR_THRESHOLD, GRID_GAP } from "./grid-layout";

const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));

vi.mock("react-native", () => ({
  Dimensions: { get: mockGet },
}));

const AVAILABLE_WIDTH = 360 - 44; // the 22px side margin, twice
const letters = (count: number) => Array.from({ length: count }, (_, i) => `${i + 1}`);

function useScreen(height: number, fontScale = 1) {
  mockGet.mockReturnValue({ width: 360, height, fontScale });
}

describe("calculateGridLayout", () => {
  beforeEach(() => useScreen(800));

  it("puts answers under each other as long as all of them fit", () => {
    expect(calculateGridLayout(letters(7))).toEqual({
      layout: "rows",
      columns: 1,
      buttonWidth: AVAILABLE_WIDTH,
    });
    expect(calculateGridLayout(letters(8)).layout).toBe("grid");
  });

  it("goes to a grid sooner on a small phone, but never below five answers", () => {
    useScreen(480);
    expect(calculateGridLayout(letters(4)).layout).toBe("rows");
    expect(calculateGridLayout(letters(5)).layout).toBe("grid");
  });

  it("puts three very short answers side by side", () => {
    const layout = calculateGridLayout(letters(12));
    expect(layout.columns).toBe(3);
    expect(layout.buttonWidth).toBeCloseTo((AVAILABLE_WIDTH - 2 * GRID_GAP) / 3);
  });

  it("gives longer words two columns instead of three", () => {
    expect(calculateGridLayout([...letters(9), "Light green"])).toMatchObject({
      layout: "grid",
      columns: 2,
    });
  });

  it("keeps long answers in rows, however many there are", () => {
    const atLimit = "x".repeat(GRID_CHAR_THRESHOLD);
    expect(calculateGridLayout([...letters(20), atLimit]).layout).toBe("grid");
    expect(calculateGridLayout([...letters(20), `${atLimit}x`]).layout).toBe("rows");
  });

  it("counts large system text as longer text", () => {
    useScreen(800, 2);
    expect(calculateGridLayout([...letters(9), "Dark green"]).layout).toBe("rows");
    expect(calculateGridLayout(letters(10)).layout).toBe("grid");
  });
});
