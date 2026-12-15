import { expect, it } from "vitest";

import { zOutputCell } from "@repo/api/domains/workbook/workbook-cells.schema";
import { MODEL, PROFILE } from "@repo/multispeq-protocol/schedule";

import { scheduledSeries } from "./scheduled-series";

const code = [
  {
    set_repeats: 4,
    v_arrays: [[1000, 2000]],
    _protocol_set_: [
      {
        label: "Probe",
        pulses: [10],
        pulse_distance: ["@s0"],
        pulsed_lights: [[3]],
        detectors: [[1]],
        pulse_length: [[30]],
        pulsed_lights_brightness: [[80]],
        protocols_delay: 250,
      },
    ],
  },
];
const timing = { model: MODEL, profile: PROFILE, code, revision: "2" };
const set = [12, 15, 0, 9].map((e_time) => ({
  label: "Probe",
  data_raw: Array.from({ length: 10 }, (_, i) => i),
  e_time,
}));
it("retains the input, profile, version and firmware with the output", () => {
  const deviceResults = [{ deviceId: "a", hardware: "2", firmware: "3.211" }];
  const output = zOutputCell.parse({
    type: "output",
    id: "output",
    producedBy: "protocol",
    timing,
    deviceResults,
  });
  expect(output).toMatchObject({ timing, deviceResults });
  const series = scheduledSeries({ sample: [{ set }] }, timing, true);
  expect(series.matched).toBe(true);
  expect(series.markers).toEqual([12, 15, 0, 9]);
  expect(series.positions.filter((_, i) => i % 10 === 0)).toEqual([0.5, 261, 530.5, 791]);
  expect(series.positions.at(-1)).toBe(809);
});
it("recognizes skipped blocks without discarding real readings", () => {
  const block = { ...code[0]._protocol_set_[0], do_when: [2, 4] };
  const conditional = { ...timing, code: [{ ...code[0], _protocol_set_: [block] }] };
  const rows = [{ s: 0 }, set[1], { s: 2 }, set[3]];
  const series = scheduledSeries({ sample: [{ set: rows }] }, conditional, true);
  expect(series.matched).toBe(true);
  expect(series.positions).toHaveLength(20);
  expect(series.positions[0]).toBe(1);
  expect(series.positions[10]).toBe(271);
  expect(series.markers).toEqual([15, 9]);
  const extra = scheduledSeries({ set: [{ s: 0, data_raw: [42] }, ...rows] }, conditional, true);
  expect(extra.matched).toBe(false);
  expect(extra.values[0]).toBe(42);
});
it("falls back to order for omitted repeats, uncertain profiles or wrong counts", () => {
  const result = scheduledSeries({ set: set.slice(1) }, timing, true);
  expect(result.matched).toBe(false);
  expect(result.values).toHaveLength(30);
  expect(scheduledSeries({ set }, timing, false).matched).toBe(false);
  expect(scheduledSeries({ set }, { ...timing, model: "future" }, true).matched).toBe(false);
  expect(
    scheduledSeries({ set: [...set.slice(0, 3), { label: "Probe", data_raw: [1] }] }, timing, true)
      .matched,
  ).toBe(false);
});
