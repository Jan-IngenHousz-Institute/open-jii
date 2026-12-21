import { describe, expect, it } from "vitest";

import { BenchModel } from "./bench-model.ts";
import type { MiniParTruth } from "./bench-model.ts";

const TRUTH: MiniParTruth = {
  slope: 1.1,
  intercept: -4.2,
  channelCoefficients: [
    0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0017, 0.0011, 0.0015, 0.0014, 0.0013,
  ],
  mac: "A4:CF:12:6B:3E:01",
};

/** The default AS7341 settings: gain 2x, ATIME 100, ASTEP 999. */
const DIVISOR = 2 * 101 * 1000 * 2.78e-6;

function parRaw(counts: number[]): number {
  return counts.reduce(
    (sum, count, index) => sum + (count / DIVISOR) * (TRUTH.channelCoefficients[index] ?? 0),
    0,
  );
}

function fitLine(xs: number[], ys: number[]): { slope: number; intercept: number } {
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  const covariance = xs.reduce((sum, x, i) => sum + (x - meanX) * ((ys[i] ?? 0) - meanY), 0);
  const variance = xs.reduce((sum, x) => sum + (x - meanX) ** 2, 0);
  const slope = covariance / variance;
  return { slope, intercept: meanY - slope * meanX };
}

describe("BenchModel", () => {
  it("reads the same counts for the same seed and different ones for another", () => {
    const read = (seed: number) => {
      const bench = new BenchModel(seed);
      const sensor = bench.miniParSensor(TRUTH);
      bench.setLight(500);
      return sensor.rawCounts(DIVISOR);
    };

    expect(read(7)).toEqual(read(7));
    expect(read(7)).not.toEqual(read(8));
  });

  it("gives readings a straight-line fit recovers the sensor's slope and intercept from", () => {
    const bench = new BenchModel(42);
    const sensor = bench.miniParSensor(TRUTH);
    const xs: number[] = [];
    const ys: number[] = [];

    for (const par of [400, 800, 0]) {
      bench.setLight(par);
      xs.push(parRaw(sensor.rawCounts(DIVISOR)));
      ys.push(bench.referencePar);
    }
    const fit = fitLine(xs, ys);

    expect(Math.abs(fit.slope / TRUTH.slope - 1)).toBeLessThan(0.01);
    expect(Math.abs(fit.intercept / TRUTH.intercept - 1)).toBeLessThan(0.01);
  });

  it("keeps PAR a linear function of the channels whatever the spectrum", () => {
    const bench = new BenchModel(3);
    const sensor = bench.miniParSensor(TRUTH);
    const spectra = [
      [0.3, 0.1, 0.1, 0.1, 0.1, 0.1, 0.05, 0.05, 0.05, 0.05],
      [0.02, 0.03, 0.05, 0.1, 0.2, 0.2, 0.2, 0.1, 0.05, 0.05],
    ];

    for (const spectrum of spectra) {
      bench.setLight(600, spectrum);
      const predicted = TRUTH.slope * parRaw(sensor.rawCounts(DIVISOR)) + TRUTH.intercept;

      expect(Math.abs(predicted / 600 - 1)).toBeLessThan(0.005);
    }
  });

  it("clips a channel at the chip's full scale", () => {
    const bench = new BenchModel(1);
    const sensor = bench.miniParSensor(TRUTH);
    bench.setLight(100_000);

    expect(Math.max(...sensor.rawCounts(DIVISOR))).toBe(65_535);
  });

  it("refuses a light whose spectrum has the wrong number of bands", () => {
    const bench = new BenchModel(1);

    expect(() => bench.setLight(100, [1])).toThrow(/10 bands/);
  });
});

describe("LedPanel", () => {
  const LED_2 = { channel: 9, slope: 0.08, intercept: -4 };

  it("puts each lit LED's line on its own channel and nothing elsewhere", () => {
    const panel = new BenchModel(5).ledPanel(new Map([[2, LED_2]]), 0);
    panel.drive(2, 300);

    expect(panel.basicCounts(9)).toBeCloseTo(0.08 * 300 - 4, 9);
    expect(panel.basicCounts(3)).toBe(0);
  });

  it("is dark at level zero and below the level where the LED starts to emit", () => {
    const panel = new BenchModel(5).ledPanel(new Map([[2, LED_2]]), 0);

    expect(panel.basicCounts(9)).toBe(0);
    panel.drive(2, 20);
    expect(panel.basicCounts(9)).toBe(0);
  });

  it("varies a reading by the seeded noise and no more", () => {
    const panel = new BenchModel(5).ledPanel(new Map([[2, LED_2]]), 1e-4);
    panel.drive(2, 500);

    expect(Math.abs(panel.basicCounts(9) / (0.08 * 500 - 4) - 1)).toBeLessThan(1e-3);
  });
});
