import type { RunTiming } from "@repo/api/domains/workbook/workbook-cells.schema";
import type { Occurrence, Schedule } from "@repo/multispeq-protocol/schedule";
import { MODEL, PROFILE, schedule } from "@repo/multispeq-protocol/schedule";

import type { MeasurementTimeseries, OutputRecord, ProtocolJson } from "./pipeline";
import { scheduledLights } from "./scheduled-lights";

interface DeviceTiming {
  markers: (number | null)[];
  spanMs?: number;
  intervals: { repeat: number; measuredMs: number; knownMs?: number }[];
}

function record(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

// A marker-only measurement need not contain any data_raw arrays.
function measurement(data: unknown) {
  const wrapper = record(data);
  let raw: unknown =
    wrapper.sample_raw ?? wrapper.sample ?? (Array.isArray(wrapper.set) ? [wrapper] : data);
  if (typeof wrapper.sample_raw === "string") {
    try {
      raw = JSON.parse(wrapper.sample_raw);
    } catch {
      raw = [];
    }
  }
  const multipleSets =
    Array.isArray(raw) &&
    raw.length > 1 &&
    raw.some((item: unknown) => Array.isArray(record(item).set));
  const rows = (Array.isArray(raw) ? raw : [])
    .flatMap((v: unknown) => {
      const row = record(v);
      return Array.isArray(row.set) ? row.set.map(record) : [row];
    })
    // Firmware emits only the zero-based repeat index for a skipped block.
    .filter((row) => !(counter(row.s) && Object.keys(row).length === 1));
  return { rows, multipleSets };
}

function counter(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function marker(value: unknown) {
  if (counter(value)) return { base: null, ms: value };
  if (Array.isArray(value) && value.length === 2 && counter(value[0]) && counter(value[1])) {
    return { base: value[0], ms: value[1] };
  }
}

function clockFor(
  { rows, multipleSets }: ReturnType<typeof measurement>,
  plan?: Schedule,
): DeviceTiming {
  const ticks = rows.map((row) => marker(row.e_time));
  const clock: DeviceTiming = { markers: ticks.map((t) => t?.ms ?? null), intervals: [] };
  if (multipleSets || (plan && rows.length !== plan.records.length)) return clock;
  const groups = new Map<number, { ms: number; record: Occurrence }[]>();
  let first: number | undefined;
  let previous: ReturnType<typeof marker>;
  for (const [i, tick] of ticks.entries()) {
    const expected = plan?.records[i];
    if (expected && (expected.markerKnownUs !== undefined) !== !!tick) return clock;
    if (!tick) {
      if ("e_time" in rows[i]) return clock;
      continue;
    }
    if (previous && (previous.base !== tick.base || tick.ms < previous.ms)) return clock;
    if (previous && first === undefined) first = previous.ms;
    previous = tick;
    if (expected) {
      const group = groups.get(expected.repeat) ?? [];
      group.push({ ms: tick.ms, record: expected });
      groups.set(expected.repeat, group);
    }
  }
  if (first === undefined || !previous) return clock;
  clock.spanMs = previous.ms - first;

  // Only standalone markers delimit an unambiguous slice of scheduled work.
  for (const [repeat, group] of groups) {
    if (group.length !== 2) continue;
    const [{ ms: start, record: a }, { ms: end, record: b }] = group;
    if (
      a.path === b.path ||
      a.first !== a.end ||
      b.first !== b.end ||
      a.markerKnownUs === undefined ||
      b.markerKnownUs === undefined
    )
      continue;
    clock.intervals.push({
      repeat,
      measuredMs: end - start,
      knownMs: (b.markerKnownUs - a.markerKnownUs) / 1000,
    });
  }
  return clock;
}

export function deviceTiming(data: unknown): DeviceTiming {
  return clockFor(measurement(data));
}

const MAX_SLOTS = 100_000;

// A detector-free pulse still costs a slot. Check the entire schedule before
// expanding a single pulse, whether the x axis uses time or sample order.
function withinPlotBudget(plan: Schedule) {
  return plan.steps.reduce((n, step) => n + step.pulses * step.lights.length, 0) <= MAX_SLOTS;
}

function clockOnlyIssue({ rule }: Schedule["issues"][number]) {
  return rule === "multispeq.clamp" || rule === "multispeq.device";
}

function indexedSchedule(code: unknown, plan: Schedule) {
  // A clean plan gives the channel order however the blocks are written.
  const issues = plan.issues.filter((issue) => !clockOnlyIssue(issue));
  if (!issues.length) return plan;

  // Only the missing-interval recovery below needs the _protocol_set_ shape.
  if (!Array.isArray(code) || code.length !== 1) return;
  const header = record(code[0]);
  const blocks: unknown = header._protocol_set_;
  if (!Array.isArray(blocks)) return;
  if (
    issues.some(
      ({ rule, path }) => rule !== "multispeq.field.missing" || !path.includes("/pulse_distance/"),
    )
  )
    return;

  // RIDES 2.0 omits the last PAM interval. The scheduler skips that pulse
  // train entirely. Use unit spacing to recover its channel order only.
  // Never expose this copy to the clock, light overlays or timing preview.
  const order = schedule([
    {
      ...header,
      _protocol_set_: blocks.map((value: unknown) => {
        const block = record(value);
        if (!Array.isArray(block.pulses)) return block;
        return { ...block, pulse_distance: block.pulses.map(() => 1) };
      }),
    },
  ]);
  if (order.issues.every(clockOnlyIssue)) return order;
}

function alignRows(rows: Record<string, unknown>[], records: Occurrence[]) {
  const values: number[] = [];
  let unmatched = Math.abs(rows.length - records.length);
  rows.forEach((row, i) => {
    const readings: unknown[] = Array.isArray(row.data_raw) ? row.data_raw : [];
    const expected = records.at(i);
    for (const v of readings) if (typeof v === "number" && Number.isFinite(v)) values.push(v);
    if (!expected) return;
    if (
      (row.label ?? "") !== expected.label ||
      // Firmware skips were removed by measurement(). Some imported rows
      // also carry a repeat tag, which must agree with the schedule.
      ("s" in row && row.s !== expected.repeat) ||
      readings.length !== expected.samples ||
      !readings.every(Number.isFinite) ||
      (!Array.isArray(row.data_raw) && row.data_raw !== undefined)
    ) {
      unmatched++;
    }
  });
  return { values, unmatched };
}

function occurrenceLabels(records: Occurrence[]) {
  // The original Plotly view normalizes each occurrence independently, so a
  // generated suffix must never reuse a label that another block already has.
  const counts = new Map<string, number>();
  for (const { label, samples } of records) {
    if (samples) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const used = new Set(records.map(({ label }) => label));
  const next = new Map<string, number>();
  return records.map(({ label, samples }) => {
    if (!samples || (counts.get(label) ?? 0) < 2) return label;
    let index = next.get(label) ?? 0;
    let name: string;
    do name = label ? `${label} #${index++}` : `#${++index}`;
    while (used.has(name));
    next.set(label, index);
    used.add(name);
    return name;
  });
}

function plotSamples(plan: Schedule, values: number[], timed: boolean) {
  const ledTrace = { x: [] as number[], y: [] as number[] };
  function light(led: number, startUs: number, durationUs: number) {
    if (led <= 0) return;
    ledTrace.x.push(startUs / 1000, (startUs + durationUs) / 1000, NaN);
    ledTrace.y.push(led, led, NaN);
  }
  const positions: number[] = [];
  const channels: string[] = [];
  const outputs: OutputRecord[] = [];
  const labels = occurrenceLabels(plan.records);
  plan.records.forEach((expected, i) => {
    for (const step of plan.steps.slice(expected.first, expected.end)) {
      const start = timed ? step.startUs : null;
      if (start !== null && step.kind === "illumination")
        for (const led of step.lights) light(led, start, step.durationUs);
      if (step.kind !== "pulse") continue;
      if (start !== null && step.lights.length === 1) light(step.lights[0], start, step.durationUs);
      for (let p = 0; p < step.pulses; p++)
        step.lights.forEach((led, k) => {
          const slot =
            start === null ? NaN : start + (p * step.lights.length + k) * step.intervalUs;
          if (start !== null && step.lights.length > 1) light(led, slot, step.intervalUs);
          if (led <= 0 || step.detectors[k] <= 0) return;
          const timestamp_us = slot + step.intervalUs / 2;
          outputs.push({
            sub_protocol: labels[i],
            phase_index: step.cycle,
            pulse_index: p,
            detector: step.detectors[k],
            light: led,
            timestamp_us,
            value: values[outputs.length],
          });
          if (!timed) return;
          positions.push(timestamp_us / 1000);
          channels.push("LED " + led + " · D" + step.detectors[k]);
        });
    }
  });
  return { outputs, labels, ledTrace, positions, channels };
}

export function scheduledSeries(data: unknown, timing: RunTiming, verified: boolean) {
  const plan = schedule(timing.code);
  const input = measurement(data);
  const { rows } = input;
  const supported =
    timing.model === MODEL &&
    timing.profile === PROFILE &&
    Array.isArray(timing.code) &&
    (timing.code.length === 1 ||
      timing.code.every((item: unknown) => !("_protocol_set_" in record(item)))) &&
    !input.multipleSets &&
    !plan.issues.some(
      (issue) => issue.rule === "multispeq.limit" || issue.rule === "multispeq.layout",
    );
  const timed = supported && verified && !plan.partial && !plan.issues.length;
  const order = supported ? (timed ? plan : indexedSchedule(timing.code, plan)) : undefined;
  const { values, unmatched } = alignRows(rows, (order ?? plan).records);
  const comparable = supported && verified && !unmatched && (!order || order === plan);
  const clock = clockFor(input, comparable ? plan : undefined);
  const samples =
    order && !unmatched && withinPlotBudget(order) ? plotSamples(order, values, timed) : undefined;
  const aligned = samples?.outputs.length === values.length;
  const matched = timed && aligned;
  const figure: MeasurementTimeseries | undefined =
    aligned && values.length
      ? {
          outputs: samples.outputs,
          inputs: matched
            ? scheduledLights(plan, timing.code as ProtocolJson[], samples.labels, rows)
            : [],
          totalDurationUs: matched ? plan.totalUs : 0,
          unmatchedRecords: 0,
        }
      : undefined;

  return {
    matched,
    figure,
    verified,
    profile: timing.profile,
    revision: timing.revision,
    comparable,
    values,
    positions: samples?.positions ?? [],
    ledTrace: samples?.ledTrace ?? { x: [], y: [] },
    channels: samples?.channels ?? [],
    markers: clock.markers,
    clock,
    unmatched,
    plan,
  };
}

export type ScheduledSeries = ReturnType<typeof scheduledSeries>;
