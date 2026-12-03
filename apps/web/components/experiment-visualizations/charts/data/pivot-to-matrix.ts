import { detectAxisType } from "@repo/ui/components/charts/utils";

import { coerceCell } from "./cell-coercion";

/**
 * Reshape pre-aggregated `(x, y, z)` rows into the `(xCategories,
 * yCategories, z[][])` triple Plotly's `heatmap` and `contour` traces
 * expect. Plotly's z layout is `z[yIndex][xIndex]`.
 *
 * Numeric and ISO-timestamp axes are sorted ascending so the grid is
 * monotonic regardless of row order (an unsorted numeric axis makes
 * `contour` draw scrambled iso-lines; the warehouse returns time buckets in
 * no particular order). Genuine string-category axes keep first-seen order.
 */
export function pivotToMatrix(
  rows: Record<string, unknown>[],
  xColumn: string,
  yColumn: string,
  zRowKey: string,
) {
  const { xCategories, yCategories, buildMatrix } = prepareMatrixPivot(
    rows,
    xColumn,
    yColumn,
    zRowKey,
  );
  return { xCategories, yCategories, z: buildMatrix() };
}

export function prepareMatrixPivot(
  rows: Record<string, unknown>[],
  xColumn: string,
  yColumn: string,
  zRowKey: string,
  includeEmptyAxes = false,
) {
  const xSeen = new Set<string | number>();
  const ySeen = new Set<string | number>();
  const xCategoriesRaw: (string | number)[] = [];
  const yCategoriesRaw: (string | number)[] = [];
  const cells: { x: string | number; y: string | number; z: number }[] = [];

  for (const row of rows) {
    const xCell = coerceCell(row[xColumn]);
    const yCell = coerceCell(row[yColumn]);
    const zCell = coerceCell(row[zRowKey]);
    if (xCell === null || yCell === null) {
      continue;
    }
    if (!includeEmptyAxes && typeof zCell !== "number") {
      continue;
    }

    if (!xSeen.has(xCell)) {
      xSeen.add(xCell);
      xCategoriesRaw.push(xCell);
    }
    if (!ySeen.has(yCell)) {
      ySeen.add(yCell);
      yCategoriesRaw.push(yCell);
    }
    if (typeof zCell === "number") {
      cells.push({ x: xCell, y: yCell, z: zCell });
    }
  }

  const xCategories = orderCategories(xCategoriesRaw);
  const yCategories = orderCategories(yCategoriesRaw);

  return {
    xCategories,
    yCategories,
    buildMatrix: () => {
      const xIndex = new Map<string | number, number>(xCategories.map((v, i) => [v, i]));
      const yIndex = new Map<string | number, number>(yCategories.map((v, i) => [v, i]));

      const z: number[][] = new Array<number[]>(yCategories.length);
      for (let i = 0; i < yCategories.length; i++) {
        z[i] = new Array<number>(xCategories.length).fill(NaN);
      }
      // Later cells with the same (x, y) overwrite earlier ones.
      for (const { x, y, z: value } of cells) {
        const xi = xIndex.get(x);
        const yi = yIndex.get(y);
        if (xi === undefined || yi === undefined) {
          continue;
        }
        z[yi][xi] = value;
      }
      return z;
    },
  };
}

/** Sort numeric and ISO-timestamp axes ascending; leave categorical axes first-seen. */
function orderCategories(categories: (string | number)[]): (string | number)[] {
  const allNumeric = categories.every((c) => typeof c === "number");
  if (allNumeric) {
    return [...categories].sort((a, b) => Number(a) - Number(b));
  }

  // Parsed, not code-unit: offsets and fractional seconds break string order.
  const allDates = detectAxisType(categories) === "date";
  if (allDates) {
    return [...categories].sort((a, b) => Date.parse(String(a)) - Date.parse(String(b)));
  }

  return categories;
}
