import { describe, expect, it } from "vitest";

import { BENCH_FILTERS, OpticalFilter } from "./optical-filter.ts";

describe("OpticalFilter", () => {
  it("passes most light at its centre and leaks a little far from it", () => {
    const filter = new OpticalFilter("filter e004", 480);

    expect(filter.transmission(480)).toBeCloseTo(0.95);
    expect(filter.transmission(900)).toBeCloseTo(0.05);
  });

  it("gives every channel a non-negative share, brightest on the channel nearest its centre", () => {
    const spectrum = new OpticalFilter("filter e004", 480).spectrum();

    expect(spectrum).toHaveLength(10);
    expect(spectrum.every((share) => share >= 0)).toBe(true);
    expect(spectrum.indexOf(Math.max(...spectrum))).toBe(2);
  });

  it("lets the clear channel see the visible range as a whole", () => {
    const spectrum = new OpticalFilter("filter e008", 555).spectrum();
    const clear = spectrum[8] ?? Number.NaN;

    expect(clear).toBeGreaterThan(0.05);
    expect(clear).toBeLessThan(Math.max(...spectrum));
  });

  it("names fifteen filters with distinct spectra", () => {
    const names = new Set(BENCH_FILTERS.map((filter) => filter.name));
    const spectra = new Set(BENCH_FILTERS.map((filter) => filter.spectrum().join(",")));

    expect(names.size).toBe(15);
    expect(spectra.size).toBe(15);
  });
});
