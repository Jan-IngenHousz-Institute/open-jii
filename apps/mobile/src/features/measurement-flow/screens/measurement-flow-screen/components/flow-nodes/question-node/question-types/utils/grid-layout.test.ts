import { describe, expect, it } from "vitest";

import { calculateGridLayout, GRID_CHAR_THRESHOLD } from "./grid-layout";

const WINDOW_WIDTH = 360;
const AVAILABLE_WIDTH = WINDOW_WIDTH - 32; // matches the 32px padding offset

describe("calculateGridLayout", () => {
  it("uses a tall 2-column grid for two short options", () => {
    const layout = calculateGridLayout(["Yes", "No"], WINDOW_WIDTH);
    expect(layout).toMatchObject({ layout: "grid", columns: 2, buttonHeight: 60 });
    expect(layout.buttonWidth).toBeCloseTo((AVAILABLE_WIDTH - 8) / 2);
  });

  it("uses a 2-column grid for three or four short options", () => {
    expect(calculateGridLayout(["A", "B", "C"], WINDOW_WIDTH)).toMatchObject({
      layout: "grid",
      columns: 2,
      buttonHeight: 50,
    });
  });

  it("uses a 3-column grid for five or six short options", () => {
    expect(calculateGridLayout(["A", "B", "C", "D", "E"], WINDOW_WIDTH)).toMatchObject({
      layout: "grid",
      columns: 3,
      buttonHeight: 45,
    });
  });

  it("shrinks the grid buttons for seven or more short options", () => {
    expect(
      calculateGridLayout(["1", "2", "3", "4", "5", "6", "7", "8"], WINDOW_WIDTH),
    ).toMatchObject({
      layout: "grid",
      columns: 3,
      buttonHeight: 40,
    });
  });

  it("keeps the grid when the longest option is exactly at the threshold", () => {
    const option = "x".repeat(GRID_CHAR_THRESHOLD);
    expect(calculateGridLayout([option, "y"], WINDOW_WIDTH).layout).toBe("grid");
  });

  it("switches to a full-width list when an option exceeds the threshold", () => {
    const longOption = "x".repeat(GRID_CHAR_THRESHOLD + 1);
    const layout = calculateGridLayout([longOption, "Short"], WINDOW_WIDTH);
    expect(layout).toMatchObject({ layout: "list", columns: 1, buttonHeight: 48 });
    expect(layout.buttonWidth).toBe(AVAILABLE_WIDTH);
  });

  it("uses the list layout for realistic long sentence answers", () => {
    const layout = calculateGridLayout(
      ["I strongly agree with this statement", "I disagree"],
      WINDOW_WIDTH,
    );
    expect(layout).toMatchObject({ layout: "list", columns: 1 });
  });
});
