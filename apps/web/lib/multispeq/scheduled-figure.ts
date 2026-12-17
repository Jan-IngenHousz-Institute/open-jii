import type { RunTiming } from "@repo/api/domains/workbook/workbook-cells.schema";
import type { Span } from "@repo/multispeq-protocol/schedule";

import { extractMeasurement } from "./detect";
import type {
  InputRecord,
  OutputRecord,
  MeasurementTimeseries,
  ProtocolJson,
  ProtocolSetEntry,
} from "./pipeline";
import { measurementToTimeseries } from "./pipeline";
import type { scheduledSeries } from "./scheduled-series";

// The schedule resolves the pulsed channels. It leaves the brightness and
// nonpulsed LED fields on the source block. Use the same positions for them.
function lightValue(raw: unknown, header: ProtocolJson, step: Span): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const ref = typeof raw === "string" && /^(#l|@[spn])(\d+)(?::(\d+))?$/.exec(raw);
  if (!ref) return null;
  const row = header.v_arrays?.[Number(ref[2])];
  if (!row?.length) return null;
  if (ref[1] === "#l") return row.length;
  const index =
    ref[1] === "@n" ? Number(ref[3]) : (ref[1] === "@p" ? step.inner : step.repeat) % row.length;
  const value = row[index];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function cycleRow(rows: unknown[] | undefined, cycle: number): unknown[] {
  const values = rows?.[cycle] ?? rows?.at(-1);
  return Array.isArray(values) ? values : [];
}

function preBrightness(block: ProtocolSetEntry, step: Span): unknown {
  // The path points at the duration in either [led, brightness, duration]
  // or an array of such tuples. Durations can themselves be arrays.
  const pre = block.pre_illumination ?? [];
  const path = step.path.split("/pre_illumination/")[1].split("/").map(Number);
  const multi = Array.isArray(pre[0]);
  const tuple = multi ? pre[path[0]] : pre;
  const levels: unknown = Array.isArray(tuple) ? tuple[1] : undefined;
  const index = path[multi ? 2 : 1] ?? 0;
  return Array.isArray(levels) ? (levels[index] ?? levels.at(-1)) : levels;
}

export function scheduledFigure(
  series: ReturnType<typeof scheduledSeries>,
  timing: RunTiming,
): MeasurementTimeseries | null {
  if (!series.matched || !Array.isArray(timing.code)) return null;
  const header = timing.code[0] as ProtocolJson;
  const blocks = header._protocol_set_ ?? (timing.code as ProtocolSetEntry[]);
  const inputs: InputRecord[] = [];
  let ambient: number | undefined;
  let held: InputRecord[] = [];
  for (const [i, occurrence] of series.plan.records.entries()) {
    const { label, pi } = series.records[i];
    const recorded = typeof pi?.[1] === "number" && Number.isFinite(pi[1]) ? pi[1] : undefined;
    ambient ??= recorded;
    for (const step of series.plan.steps.slice(occurrence.first, occurrence.end)) {
      if (step.startUs === null || (step.kind !== "pulse" && step.kind !== "illumination"))
        continue;
      const start = step.startUs;
      // Preserve the original chart's actinic hold across inter-block waits.
      // A new pulse phase (including an explicit dark phase) ends the hold.
      for (const light of held) light.t_end_us = start;
      held = [];
      const block = blocks[step.block];
      function add(type: InputRecord["light_type"], led: number | null, brightness: number | null) {
        if (!led || led < 0) return;
        const record: InputRecord = {
          sub_protocol: label,
          phase_index: type === "pre_illumination" ? -1 : step.cycle,
          t_start_us: start,
          t_end_us: start + step.durationUs,
          led,
          brightness,
          light_type: type,
        };
        inputs.push(record);
        if (type === "actinic") held.push(record);
      }
      if (step.kind === "illumination") {
        const led = step.lights[0];
        const measured = pi?.[0] === led ? recorded : undefined;
        add(
          "pre_illumination",
          led,
          measured ?? lightValue(preBrightness(block, step), header, step) ?? ambient ?? null,
        );
        continue;
      }
      const levels = cycleRow(block.nonpulsed_lights_brightness, step.cycle);
      cycleRow(block.nonpulsed_lights, step.cycle).forEach((raw, k) => {
        add(
          "actinic",
          lightValue(raw, header, step),
          lightValue(levels[k], header, step) ?? recorded ?? ambient ?? null,
        );
      });
      const brightness = cycleRow(block.pulsed_lights_brightness, step.cycle);
      step.lights.forEach((led, k) =>
        add("measuring", led, lightValue(brightness[k], header, step)),
      );
    }
  }
  return {
    outputs: series.detectors,
    inputs,
    totalDurationUs: series.plan.totalUs,
    unmatchedRecords: 0,
  };
}

// A missing pulse interval (as in RIDES) can leave the sample order intact.
// Reuse the original decoder only for channel identities, never for a clock.
// Require every reading to match and keep the raw plot on any ambiguity.
export function indexedDetectors(
  data: unknown,
  timing: RunTiming,
  series: ReturnType<typeof scheduledSeries>,
): OutputRecord[] | undefined {
  if (
    series.matched ||
    !series.values.length ||
    series.values.length > 100_000 ||
    !Array.isArray(timing.code) ||
    timing.code.length !== 1 ||
    series.plan.issues.some(
      (issue) =>
        issue.rule !== "multispeq.clamp" &&
        issue.rule !== "multispeq.device" &&
        !(issue.rule === "multispeq.field.missing" && issue.path.includes("/pulse_distance/")),
    )
  )
    return;
  const header = timing.code[0] as ProtocolJson | null;
  const measurement = extractMeasurement(data);
  if (!header?._protocol_set_ || !measurement) return;
  try {
    const { outputs, unmatchedRecords } = measurementToTimeseries(measurement, header);
    if (
      !unmatchedRecords &&
      outputs.length === series.values.length &&
      outputs.every((record, i) => record.light > 0 && record.value === series.values[i])
    )
      return outputs;
  } catch {
    // A saved protocol can predate validation.
  }
}
