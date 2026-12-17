import type { RunTiming } from "@repo/api/domains/workbook/workbook-cells.schema";
import type { Occurrence, Schedule } from "@repo/multispeq-protocol/schedule";
import { MODEL, PROFILE, schedule } from "@repo/multispeq-protocol/schedule";

import type { OutputRecord } from "./pipeline";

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
    .filter(
      (row) =>
        !(Object.keys(row).length === 1 && Number.isSafeInteger(row.s) && Number(row.s) >= 0),
    );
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

export function scheduledSeries(data: unknown, timing: RunTiming, verified: boolean) {
  const plan = schedule(timing.code);
  const input = measurement(data);
  const { rows } = input;
  const comparable =
    verified &&
    timing.model === MODEL &&
    timing.profile === PROFILE &&
    Array.isArray(timing.code) &&
    (timing.code.length === 1 ||
      timing.code.every((item: unknown) => !("_protocol_set_" in record(item)))) &&
    !input.multipleSets &&
    !plan.issues.some(
      (issue) => issue.rule === "multispeq.limit" || issue.rule === "multispeq.layout",
    );
  // Bound the entire plot, including dark slots and LEDs without a detector.
  const slots = plan.steps.reduce((n, step) => n + step.pulses * step.lights.length, 0);
  const timed = comparable && !plan.partial && plan.issues.length === 0 && slots <= 100_000;
  const ledTrace = { x: [] as number[], y: [] as number[] };
  function light(led: number, startUs: number, durationUs: number) {
    if (led <= 0) return;
    ledTrace.x.push(startUs / 1000, (startUs + durationUs) / 1000, NaN);
    ledTrace.y.push(led, led, NaN);
  }
  const values: number[] = [],
    positions: number[] = [],
    channels: string[] = [];
  const detectors: OutputRecord[] = [];
  // The original Plotly view normalizes each occurrence independently.
  const counts = new Map<string, number>();
  for (const { label, samples } of plan.records) {
    if (samples) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  const records = plan.records.map(({ label, samples }, i) => {
    const index = seen.get(label) ?? 0;
    if (samples) seen.set(label, index + 1);
    const pi = rows[i]?.pi;
    return {
      label:
        samples && (counts.get(label) ?? 0) > 1
          ? label
            ? `${label} #${index}`
            : `#${index + 1}`
          : label,
      pi: Array.isArray(pi) ? (pi as unknown[]) : undefined,
    };
  });
  let unmatched = Math.abs(rows.length - plan.records.length);
  rows.forEach((row, i) => {
    const readings: unknown[] = Array.isArray(row.data_raw) ? row.data_raw : [];
    const expected = plan.records[i];
    for (const v of readings) if (typeof v === "number" && Number.isFinite(v)) values.push(v);
    if (i >= plan.records.length) return;
    if (
      (row.label ?? "") !== expected.label ||
      ("s" in row && row.s !== expected.repeat) ||
      readings.length !== expected.samples ||
      !readings.every(Number.isFinite) ||
      (!Array.isArray(row.data_raw) && row.data_raw !== undefined)
    ) {
      unmatched++;
      return;
    }
    if (!timed) return;
    for (const step of plan.steps.slice(expected.first, expected.end)) {
      const start = step.startUs;
      if (start === null) continue;
      if (step.kind === "illumination")
        for (const led of step.lights) light(led, start, step.durationUs);
      if (step.kind !== "pulse") continue;
      if (step.lights.length === 1) light(step.lights[0], start, step.durationUs);
      for (let p = 0; p < step.pulses; p++)
        step.lights.forEach((led, k) => {
          const slot = start + (p * step.lights.length + k) * step.intervalUs;
          if (step.lights.length > 1) light(led, slot, step.intervalUs);
          if (led <= 0 || step.detectors[k] <= 0) return;
          const timestamp_us = slot + step.intervalUs / 2;
          detectors.push({
            sub_protocol: records[i].label,
            phase_index: step.cycle,
            pulse_index: p,
            detector: step.detectors[k],
            light: led,
            timestamp_us,
            value: values[positions.length],
          });
          positions.push(timestamp_us / 1000);
          channels.push("LED " + led + " · D" + step.detectors[k]);
        });
    }
  });
  const aligned = comparable && unmatched === 0;
  const clock = clockFor(input, aligned ? plan : undefined);
  const matched = timed && unmatched === 0 && values.length === positions.length;
  return {
    matched,
    records,
    detectors: matched ? detectors : [],
    comparable: aligned,
    values,
    positions,
    ledTrace,
    markers: clock.markers,
    clock,
    channels,
    unmatched,
    plan,
  };
}
