import { describe, expect, it } from "vitest";

import { BenchModel } from "./bench-model.ts";
import type { MiniParTruth } from "./bench-model.ts";
import { MiniParConsole } from "./minipar-console.ts";
import { BENCH_FILTERS } from "./optical-filter.ts";
import { SpectralSweep } from "./spectral-sweep.ts";

const TRUTH: MiniParTruth = {
  slope: 1,
  intercept: -2.5,
  channelCoefficients: [
    0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0017, 0.0011, 0.0015, 0.0014, 0.0013,
  ],
  mac: "A4:CF:12:6B:3E:01",
};

/**
 * Between what the bench's noise and whole-count rounding leave of a dependent column (under
 * 3e-4 of it) and the weakest independent direction of the filter sweep (over 5e-3 of it).
 */
const TOLERANCE = 1e-3;

/** The ten channels of each point's `spec` reply, beside the column of ones the fit adds. */
function designOf(points: SpectralSweep["points"]): number[][] {
  const model = new BenchModel(2882);
  const unit = new MiniParConsole("minipar", model.miniParSensor(TRUTH));

  return points.map((point) => {
    model.setLight(point.par, point.spectrum);
    const reply = unit
      .receive("spec\n")
      .map((segment) => segment.text)
      .join("");
    const channels = reply.split(",").slice(1, 11).map(Number);
    return [...channels, 1];
  });
}

/**
 * Columns that are independent of the ones before them, by Gram-Schmidt: a column counts
 * when what is left of it after the earlier ones exceeds `TOLERANCE` of its own length.
 */
function columnRank(rows: number[][]): number {
  const width = rows[0]?.length ?? 0;
  const basis: number[][] = [];
  for (let column = 0; column < width; column++) {
    const original = rows.map((row) => row[column] ?? 0);
    let residual = original;
    for (const unit of basis) {
      const dot = residual.reduce((sum, value, index) => sum + value * (unit[index] ?? 0), 0);
      residual = residual.map((value, index) => value - dot * (unit[index] ?? 0));
    }

    const length = Math.hypot(...residual);
    if (length > TOLERANCE * Math.hypot(...original)) {
      basis.push(residual.map((value) => value / length));
    }
  }
  return basis.length;
}

describe("the seeded spectral sweep on this bench", () => {
  const sweep = new SpectralSweep(BENCH_FILTERS);

  it("covers the bare lamp, the seeded ten filters and the dark cap", () => {
    expect(sweep.covers).toEqual([
      "no filter",
      "filter e002",
      "filter e003",
      "filter e004",
      "filter e007",
      "filter e008",
      "filter e009",
      "filter e010",
      "filter e013",
      "filter e015",
      "filter e017",
      "the dark cap",
    ]);
  });

  it("reads channels that determine all ten coefficients and the intercept", () => {
    const design = designOf(sweep.points);

    expect(design).toHaveLength(12);
    expect(columnRank(design)).toBe(11);
  });

  it("would determine only a scale and the intercept if every filter passed a flat spectrum", () => {
    const flat = sweep.points.map((point) => ({ ...point, spectrum: Array(10).fill(1) }));

    expect(columnRank(designOf(flat))).toBe(2);
  });
});
