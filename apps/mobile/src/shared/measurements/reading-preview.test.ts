import { describe, expect, it } from "vitest";

import { MAX_TRACE_POINTS, thinTrace, toReadingPreview } from "./reading-preview";

const series = (length: number) => Array.from({ length }, (_, i) => i % 5);

describe("toReadingPreview", () => {
  it("takes the first series and the first number under the macro's own names", () => {
    const trace = series(10);
    expect(toReadingPreview([{ note: "ok", Phi2: 0.68, NPQt: 0.4, fluorescence: trace }])).toEqual({
      trace: { name: "fluorescence", values: trace },
      value: { name: "Phi2", value: "0.68" },
    });
  });

  it("does not call a text, a missing number or a short list a result", () => {
    expect(toReadingPreview([{ id: "123", Phi2: Number.NaN, pair: [1, 2] }])).toBeUndefined();
    expect(toReadingPreview([])).toBeUndefined();
    expect(toReadingPreview(undefined)).toBeUndefined();
  });
});

describe("thinTrace", () => {
  it("keeps a pulse of a single point in a long trace", () => {
    const values = Array.from({ length: 5000 }, (_, i) => (i === 3217 ? 9 : 1));
    const thinned = thinTrace(values) ?? [];
    expect(thinned).toHaveLength(MAX_TRACE_POINTS);
    expect(Math.max(...thinned.map((v) => v ?? 0))).toBe(9);
  });

  it("keeps a pulse of a single point right beside a missing sample", () => {
    const values = Array.from({ length: 5000 }, (_, i) => (i === 3217 ? 9 : 1));
    const thinned = thinTrace(values.map((v, i) => (i === 3218 ? null : v))) ?? [];
    expect(thinned.length).toBeLessThanOrEqual(MAX_TRACE_POINTS);
    expect(Math.max(...thinned.map((v) => v ?? 0))).toBe(9);
    expect(thinned.filter((v) => v === null)).toHaveLength(1);
  });

  it("gives up on a curve whose gaps do not fit, and keeps the number", () => {
    const values = Array.from({ length: 5000 }, (_, i) => (i % 3 ? i : null));
    expect(thinTrace(values)).toBeUndefined();
    expect(toReadingPreview([{ Phi2: 0.68, fluorescence: values }])).toEqual({
      value: { name: "Phi2", value: "0.68" },
    });
    expect(toReadingPreview([{ fluorescence: values }])).toBeUndefined();
  });

  it("keeps the order of a dip and a peak, and leaves a gap where no value was measured", () => {
    const rising = Array.from({ length: 640 }, (_, i) => (i < 320 ? i : null));
    const thinned = thinTrace(rising) ?? [];
    const measured = thinned.filter((v): v is number => v !== null);
    expect(measured).toEqual([...measured].sort((a, b) => a - b));
    expect(thinned.slice(-30).every((v) => v === null)).toBe(true);
  });

  it("leaves a short trace alone", () => {
    const values = series(MAX_TRACE_POINTS);
    expect(thinTrace(values)).toBe(values);
  });
});
