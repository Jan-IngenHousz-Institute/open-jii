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
  const value = firstNumber(outputs);
  if (!chart && !value) return undefined;
  return {
    ...(chart && { trace: { name: chart.name, values: thinTrace(chart.values) } }),
    ...(value && { value }),
  };
}

function firstNumber(outputs: MacroOutput[] | undefined): ReadingPreview["value"] {
  for (const output of outputs ?? []) {
    for (const [name, value] of Object.entries(output)) {
      if (typeof value === "number" && Number.isFinite(value))
        return { name, value: String(value) };
    }
  }
  return undefined;
}

/**
 * Keeps the lowest and highest point of every stretch, in their order, so a
 * short pulse survives. Averaging or picking every nth point would lose it.
 */
export function thinTrace(values: (number | null)[]): (number | null)[] {
  if (values.length <= MAX_TRACE_POINTS) return values;
  const stretches = MAX_TRACE_POINTS / 2;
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
    if (low < 0) thinned.push(null, null);
    else thinned.push(values[Math.min(low, high)], values[Math.max(low, high)]);
  }
  return thinned;
}
