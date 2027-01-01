import type { ScaledSize } from "react-native";

export interface GridLayoutConfig {
  /** `rows` are full-width answers under each other, `grid` puts short ones side by side. */
  layout: "rows" | "grid";
  columns: number;
  buttonWidth: number;
}

// Longest option (in characters) that still fits a compact grid cell. Anything
// longer stays a full-width, wrapping row so the text stays readable.
export const GRID_CHAR_THRESHOLD = 16;
const THREE_COLUMN_THRESHOLD = 10;

export const GRID_GAP = 8;
const SIDE_MARGIN = 22;
const ROW_HEIGHT = 64;
/** Header, question, settings and the Back bar, around the answers. */
const REST_OF_PAGE = 340;
const ALWAYS_ROWS = 4;

/** Rows are the fastest to read, so they stay as long as all of them fit without scrolling. */
export function calculateGridLayout(
  options: string[],
  { width, height, fontScale }: Pick<ScaledSize, "width" | "height" | "fontScale">,
): GridLayoutConfig {
  const availableWidth = width - 2 * SIDE_MARGIN;
  // Large text needs the room of longer text.
  const longestOption =
    options.reduce((max, option) => Math.max(max, option.length), 0) * fontScale;
  const rowsThatFit = Math.max(
    ALWAYS_ROWS,
    Math.floor((height / fontScale - REST_OF_PAGE) / ROW_HEIGHT),
  );

  if (options.length <= rowsThatFit || longestOption > GRID_CHAR_THRESHOLD) {
    return { layout: "rows", columns: 1, buttonWidth: availableWidth };
  }

  const columns = longestOption > THREE_COLUMN_THRESHOLD ? 2 : 3;
  return {
    layout: "grid",
    columns,
    buttonWidth: (availableWidth - (columns - 1) * GRID_GAP) / columns,
  };
}
