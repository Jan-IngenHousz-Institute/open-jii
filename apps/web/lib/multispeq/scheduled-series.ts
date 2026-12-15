import type { RunTiming } from "@repo/api/domains/workbook/workbook-cells.schema";
import { MODEL, PROFILE, schedule } from "@repo/multispeq-protocol/schedule";

import { extractMeasurement } from "./detect";

function record(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

export function scheduledSeries(data: unknown, timing: RunTiming, verified: boolean) {
  const plan = schedule(timing.code);
  const raw = extractMeasurement(data)?.sample_raw;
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
  const values: number[] = [],
    positions: number[] = [],
    markers: (number | null)[] = [],
    channels: string[] = [];
  let unmatched = Math.abs(rows.length - plan.records.length);
  rows.forEach((row, i) => {
    const readings: unknown[] = Array.isArray(row.data_raw) ? row.data_raw : [];
    const expected = plan.records[i];
    markers.push(typeof row.e_time === "number" ? row.e_time : null);
    for (const v of readings) if (typeof v === "number" && Number.isFinite(v)) values.push(v);
    if (i >= plan.records.length) return;
    if (
      (row.label ?? "") !== expected.label ||
      readings.length !== expected.samples ||
      !readings.every(Number.isFinite) ||
      (!Array.isArray(row.data_raw) && row.data_raw !== undefined)
    ) {
      unmatched++;
      return;
    }
    for (const step of plan.steps.slice(expected.first, expected.end)) {
      if (
        step.kind !== "pulse" ||
        step.startUs === null ||
        step.pulses * step.lights.length > 100000 ||
        positions.length > 100000
      ) {
        if (step.kind === "pulse") unmatched++;
        continue;
      }
      for (let p = 0; p < step.pulses; p++)
        step.lights.forEach((led, k) => {
          if (led <= 0 || step.detectors[k] <= 0) return;
          positions.push(
            ((step.startUs ?? 0) + (p * step.lights.length + k + 0.5) * step.intervalUs) / 1000,
          );
          channels.push("LED " + led + " · D" + step.detectors[k]);
        });
    }
  });
  const matched =
    verified &&
    timing.model === MODEL &&
    timing.profile === PROFILE &&
    Array.isArray(timing.code) &&
    timing.code.length === 1 &&
    !plan.partial &&
    plan.issues.length === 0 &&
    unmatched === 0 &&
    values.length === positions.length;
  return { matched, values, positions, markers, channels, unmatched, plan };
}
