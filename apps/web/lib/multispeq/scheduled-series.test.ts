import { createRunTiming } from "@/test/factories";
import { expect, it } from "vitest";

import { zOutputCell } from "@repo/api/domains/workbook/workbook-cells.schema";

import { deviceTiming, scheduledSeries } from "./scheduled-series";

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
const timing = createRunTiming({ code, revision: "2" });
const probe = {
  ...code[0]._protocol_set_[0],
  label: "P",
  pulses: [2],
  pulse_distance: [1000],
  detectors: [["@s0"]],
};
const row = { label: "P", data_raw: [10, 20] };

function repeatRun(rows: unknown[], condition: object = {}) {
  const header = {
    set_repeats: 2,
    v_arrays: [[1, 2]],
    _protocol_set_: [{ ...probe, ...condition }],
  };
  return scheduledSeries({ set: rows }, { ...timing, code: [header] }, false);
}

it("resolves @s by set repeat when firmware omits s from measured rows", () => {
  const complete = repeatRun([row, row]);
  expect(complete.figure?.outputs.map((sample) => sample.detector)).toEqual([1, 1, 2, 2]);
  expect(complete.positions).toEqual([]);
  expect(complete.figure?.inputs).toEqual([]);
});

it.each([{ do_when: [2] }, { do_once: 2 }])(
  "preserves repeat order across a firmware skip for %j",
  (condition) => {
    const skipped = repeatRun([{ s: 0 }, row], condition);
    expect(skipped.figure?.outputs.map((sample) => sample.detector)).toEqual([2, 2]);
  },
);

it("keeps raw values when records are truncated or imported repeat tags conflict", () => {
  for (const rows of [
    [row],
    [{ ...row, s: 1 }],
    [
      { ...row, s: 1 },
      { ...row, s: 0 },
    ],
  ]) {
    const run = repeatRun(rows);
    expect(run.figure).toBeUndefined();
    expect(run.values).toEqual(rows.flatMap((r) => r.data_raw));
  }
});

it.each([2, 100_001])("counts %i dark slots when recovering a missing pulse interval", (dark) => {
  const block = {
    ...probe,
    pulses: [dark, 2],
    detectors: [[0], [1]],
    pulsed_lights: [[0], [3]],
    pulse_length: [[0], [30]],
    pulsed_lights_brightness: [[0], [80]],
    nonpulsed_lights_brightness: [[0], [80]],
  };
  const run = scheduledSeries(
    { set: [row] },
    { ...timing, code: [{ _protocol_set_: [block] }] },
    false,
  );
  expect(run.values).toEqual([10, 20]);
  expect(run.positions).toEqual([]);
  expect(run.figure?.outputs.map((sample) => sample.value)).toEqual(
    dark === 2 ? [10, 20] : undefined,
  );
});

it("bounds the total LED slots across trains even without detector samples", () => {
  const block = {
    ...code[0]._protocol_set_[0],
    pulses: [60000],
    detectors: [[0]],
    pulse_distance: [10],
  };
  const plan = scheduledSeries(
    { set: [{ label: "Probe" }, { label: "Probe" }] },
    { ...timing, code: [block, block] },
    true,
  );
  expect(plan.matched).toBe(false);
  expect(plan.ledTrace.x).toEqual([]);
});
const set = [12, 15, 0, 9].map((e_time) => ({
  label: "Probe",
  data_raw: Array.from({ length: 10 }, (_, i) => i),
  e_time,
}));
it("distinguishes unnamed occurrences without leading spaces in the legend", () => {
  const block = { ...code[0]._protocol_set_[0], label: "", pulse_distance: [1000] };
  const rows = set.slice(0, 2).map(({ data_raw }) => ({ data_raw }));
  const series = scheduledSeries({ set: rows }, { ...timing, code: [block, block] }, true);
  expect(series.matched).toBe(true);
  expect([...new Set(series.figure?.outputs.map((d) => d.sub_protocol))]).toEqual(["#1", "#2"]);
});

it("skips generated occurrence labels that another block already uses", () => {
  const block = (label: string) => ({
    ...code[0]._protocol_set_[0],
    label,
    pulses: [2],
    pulse_distance: [1000],
  });
  const blocks = [block("P"), block("P #0"), block("P")];
  const rows = blocks.map(({ label }, i) => ({ label, data_raw: [i * 100, i * 100 + 10] }));
  const series = scheduledSeries({ set: rows }, { ...timing, code: blocks }, true);
  expect(series.matched).toBe(true);
  expect([...new Set(series.figure?.outputs.map((d) => d.sub_protocol))]).toEqual([
    "P #1",
    "P #0",
    "P #2",
  ]);
});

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

const bracketed = {
  ...timing,
  code: [
    {
      set_repeats: 2,
      v_arrays: [[5052, 17296]],
      _protocol_set_: [
        { label: "start_time", protocols_delay: 100 },
        { label: "start_time", e_time: 0 },
        { autogain: [[1, 1, 1, 10, 50000]], do_once: 1 },
        {
          ...code[0]._protocol_set_[0],
          pulse_distance: [1000],
          protocols_delay: 0,
          pre_illumination: [2, 50, "@s0"],
          environmental: [["thp"]],
        },
        { label: "SPAD", spad: [1], do_once: -1 },
        { label: "end_time", e_time: 0 },
        { label: "end_time", measurements_delay: 50 },
      ],
    },
  ],
};
const measured = [
  [1000, 10378],
  [10385, 29497],
].flatMap(([start, end], s) => [
  { s, label: "start_time", data_raw: [] },
  { s, label: "start_time", e_time: [0, start] },
  s === 0 ? { s, data_raw: [] } : { s },
  { s, label: "Probe", data_raw: set[0].data_raw },
  s === 1 ? { s, label: "SPAD", data_raw: [] } : { s },
  { s, label: "end_time", e_time: [0, end] },
  { s, label: "end_time", data_raw: [] },
]);

it("compares only explicit brackets of partial repeats while preserving device gaps and index order", () => {
  const series = scheduledSeries({ sample: [{ set: measured }] }, bracketed, true);
  expect(series.matched).toBe(false);
  expect(series.unmatched).toBe(0);
  expect(series.values).toHaveLength(20);
  expect(series.positions).toEqual([]);
  expect(series.clock).toEqual({
    markers: [null, 1000, null, null, 10378, null, null, 10385, null, null, 29497, null],
    spanMs: 28497,
    intervals: [
      { repeat: 0, measuredMs: 9378, knownMs: 5062 },
      { repeat: 1, measuredMs: 19112, knownMs: 17306 },
    ],
  });
});
it("keeps measured spans independent of unverified schedules and legacy scalar markers", () => {
  const data = { sample_raw: JSON.stringify([{ set: measured }]) };
  expect(deviceTiming(data)).toMatchObject({ spanMs: 28497, intervals: [] });
  expect(scheduledSeries(data, bracketed, false).clock).toMatchObject({
    spanMs: 28497,
    intervals: [],
  });
  expect(scheduledSeries(data, { ...bracketed, profile: "other" }, true).clock.intervals).toEqual(
    [],
  );
  expect(deviceTiming([{ e_time: 0 }, { data_raw: [1] }, { e_time: 95 }])).toEqual({
    markers: [0, null, 95],
    spanMs: 95,
    intervals: [],
  });
  expect(deviceTiming({ set })).toEqual({ markers: [12, 15, 0, 9], intervals: [] });
});

it.each([
  null,
  [0],
  [0, 11, 0],
  [0, "11"],
  [0, -1],
  [0, Infinity],
  [0, 1.5],
  [-1, 11],
  [1, 11],
  [0, 9],
  11,
])("does not bridge a malformed, incompatible or reset device clock (%j)", (invalid) => {
  const rows = [{ e_time: [0, 10] }, { e_time: invalid }, { e_time: [0, 20] }];
  expect(deviceTiming({ set: rows }).spanMs).toBeUndefined();
});
it("does not span separate sets, rollover, absent markers or ambiguous repeated rows", () => {
  expect(deviceTiming({ sample_raw: "[" })).toEqual({ markers: [], intervals: [] });
  expect(deviceTiming([{ set: [{ e_time: 1 }] }, { set: [{ e_time: 3 }] }]).spanMs).toBeUndefined();
  expect(deviceTiming([{ e_time: [0, 4294967295] }, { e_time: [0, 0] }]).spanMs).toBeUndefined();
  expect(deviceTiming({ set: [{ label: "start_time" }, { label: "end_time" }] })).toEqual({
    markers: [null, null],
    intervals: [],
  });
  const mismatch = (i: number, replacement: object) =>
    scheduledSeries(
      { set: measured.map((row, j) => (j === i ? replacement : row)) },
      bracketed,
      true,
    ).clock;
  expect(mismatch(1, { s: 0, label: "start_time" }).spanMs).toBeUndefined();
  expect(mismatch(0, { ...measured[0], e_time: [0, 10] }).intervals).toEqual([]);
  expect(mismatch(3, { ...measured[3], data_raw: [1] }).intervals).toEqual([]);
  expect(mismatch(3, { ...measured[3], label: "other" }).intervals).toEqual([]);
  expect(mismatch(8, { ...measured[8], s: 0 }).intervals).toEqual([]);
  expect(scheduledSeries({ set: measured.slice(0, 7) }, bracketed, true).clock.intervals).toEqual(
    [],
  );
});

it("does not compare clock readings across repeats or within a repeated marker block", () => {
  const ticks = [{ e_time: [25, 100] }, { e_time: [25, 120] }];
  for (const header of [
    { set_repeats: 2, _protocol_set_: [{ e_time: 0 }] },
    { _protocol_set_: [{ e_time: 0, protocol_repeats: 2 }] },
    { _protocol_set_: [{ e_time: 0, protocols_pre_delay: 12 }, { e_time: 0 }] },
  ]) {
    expect(scheduledSeries(ticks, { ...timing, code: [header] }, true).clock).toEqual({
      markers: [100, 120],
      spanMs: 20,
      intervals: [],
    });
  }
});

it("keeps all readings on index for a complete but unverified schedule", () => {
  const series = scheduledSeries({ set }, timing, false);
  expect(series.positions).toEqual([]);
  expect(series.values).toHaveLength(40);
});

it("gives a clean unverified plan the indexed chart whether or not blocks sit in _protocol_set_", () => {
  const block = {
    ...probe,
    pulsed_lights: [[3, 3]],
    detectors: [[1, 2]],
    pulse_length: [[30, 30]],
    pulsed_lights_brightness: [[80, 80]],
  };
  // Firmware 3.211 runs a bare protocol as a one-block _protocol_set_ but leaves
  // out the "set" wrapper in its reply (shapes recorded from a cabled device).
  const p = { label: "P", data_raw: [10, 200, 30, 100] };
  const channels = (code: unknown[], data: unknown) =>
    scheduledSeries(data, { ...timing, code }, false).figure?.outputs.map(
      ({ sub_protocol, detector, value }) => [sub_protocol, detector, value],
    );
  const wrapped = channels([{ _protocol_set_: [block] }], {
    sample: [{ protocol_id: "", set: [p] }],
  });
  expect(wrapped).toEqual([
    ["P", 1, 10],
    ["P", 2, 200],
    ["P", 1, 30],
    ["P", 2, 100],
  ]);
  expect(channels([block], { sample: [{ protocol_id: "", ...p }] })).toEqual(wrapped);
});

it("treats a flat sequence as one set and preserves independent clock evidence on mismatches", () => {
  const run = {
    ...timing,
    code: [
      { e_time: 0 },
      { ...code[0]._protocol_set_[0], pulse_distance: [1000], protocols_delay: 0 },
      { e_time: 0 },
    ],
  };
  const rows = [
    { e_time: [0, 12] },
    { label: "Probe", data_raw: set[0].data_raw },
    { e_time: [0, 32] },
  ];
  const result = scheduledSeries({ set: rows }, run, true);
  expect(result.matched).toBe(true);
  expect(result.clock.intervals).toEqual([{ repeat: 0, knownMs: 10, measuredMs: 20 }]);
  const extra = scheduledSeries({ set: [{}, ...rows] }, run, true);
  expect(extra.clock).toMatchObject({ spanMs: 20, intervals: [] });
  expect(extra.matched).toBe(false);
});
