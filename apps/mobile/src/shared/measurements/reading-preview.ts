import { formatMacroNumber } from "~/shared/measurements/format-macro-number";
import type { MacroOutput } from "~/shared/measurements/macro-output";
import { partitionMacroOutput } from "~/shared/measurements/partition-macro-output";

/** What a list row shows of a result: enough for a small curve or one number. */
export interface ReadingPreview {
  trace?: { name: string; values: (number | null)[] };
  value?: { name: string; value: string };
}

export const MAX_TRACE_POINTS = 64;
const MIN_TRACE_POINTS = 8;

/** The macro's own first series and first number, under the names it gave them. */
export function toReadingPreview(outputs: MacroOutput[] | undefined): ReadingPreview | undefined {
  const chart = partitionMacroOutput(outputs).charts.find(
    ({ values }) => values.filter((v) => v !== null).length >= MIN_TRACE_POINTS,
  );
  const values = chart && thinTrace(chart.values);
  const value = firstNumber(outputs);
  if (!values && !value) return undefined;
  return {
    ...(values && { trace: { name: chart.name, values } }),
    ...(value && { value }),
  };
}

function firstNumber(outputs: MacroOutput[] | undefined): ReadingPreview["value"] {
  for (const output of outputs ?? []) {
    for (const [name, value] of Object.entries(output)) {
      if (typeof value === "number" && Number.isFinite(value))
        return { name, value: formatMacroNumber(value) };
    }
  }
  return undefined;
}

/**
 * Keeps the lowest and highest point of every stretch, in their order, so a
 * short pulse survives. Averaging or picking every nth point would lose it. A
 * stretch with missing samples keeps the gap as well, so that no line is drawn
 * over it. Undefined when the gaps do not fit: then there is no honest curve.
 */
export function thinTrace(values: (number | null)[]): (number | null)[] | undefined {
  if (values.length <= MAX_TRACE_POINTS) return values;
  const slots = values.includes(null) ? 3 : 2;
  const stretches = Math.floor(MAX_TRACE_POINTS / slots);
  const thinned: (number | null)[] = [];
  for (let s = 0; s < stretches; s++) {
    const from = Math.floor((s * values.length) / stretches);
    const to = Math.floor(((s + 1) * values.length) / stretches);
    let low = -1;
    let high = -1;
    for (let i = from; i < to; i++) {
      const value = values[i];
      if (value === null) continue;
      if (low < 0 || value < (values[low] ?? 0)) low = i;
      if (high < 0 || value > (values[high] ?? 0)) high = i;
    }
    if (low < 0) {
      thinned.push(...Array.from({ length: slots }, () => null));
      continue;
    }
    const [first, last] = [Math.min(low, high), Math.max(low, high)];
    const isMissing = (start: number, end: number) => values.slice(start, end).includes(null);
    const kept: (number | null)[] = [];
    // The stretch before may already end in this gap.
    if (isMissing(from, first) && thinned.at(-1) !== null) kept.push(null);
    kept.push(values[first]);
    if (isMissing(first, last)) kept.push(null);
    if (last !== first) kept.push(values[last]);
    if (isMissing(last, to)) kept.push(null);
    if (kept.length > slots) return undefined;
    // Repeating the end keeps every stretch equally wide.
    while (kept.length < slots) kept.push(kept[kept.length - 1]);
    thinned.push(...kept);
  }
  return thinned;
}
