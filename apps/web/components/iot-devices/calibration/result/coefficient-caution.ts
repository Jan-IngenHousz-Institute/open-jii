/** A value that moved by more than this share of its earlier value draws a caution. */
const CAUTION_SHARE = 0.2;

export interface CoefficientMove {
  /** The entry of a list that moved; null for a single number. */
  index: number | null;
  before: number;
  after: number;
}

function hasMoved(before: number, after: number): boolean {
  return Math.abs(after - before) > CAUTION_SHARE * Math.abs(before);
}

/**
 * Where a coefficient moved past the caution, value by value for a list. An earlier value near
 * zero cautions on almost any change, which is accepted because a caution never blocks approval.
 */
export function coefficientMoves(
  after: number | number[],
  before: number | number[] | undefined,
): CoefficientMove[] {
  if (typeof after === "number" && typeof before === "number") {
    return hasMoved(before, after) ? [{ index: null, before, after }] : [];
  }
  if (!Array.isArray(after) || !Array.isArray(before)) {
    return [];
  }

  return after.flatMap((value, index) => {
    const earlier = before.at(index);
    return earlier !== undefined && hasMoved(earlier, value)
      ? [{ index, before: earlier, after: value }]
      : [];
  });
}
