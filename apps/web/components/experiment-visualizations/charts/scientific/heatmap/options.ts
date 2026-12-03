export type HeatmapColorMode = "continuous" | "threshold" | "presence";

export type HeatmapValueRange = readonly [minimum: number, maximum: number];

/**
 * Heatmap options. 2D matrix of cells keyed by `(x, y)` and coloured by `z`;
 * duplicate `(x, y)` rows resolve via the per-source aggregate on Z.
 */
export interface HeatmapChartOptions {
  heatmapColorMode?: HeatmapColorMode;
  heatmapThresholds?: number[];
  heatmapColorscale?: string;
  heatmapReverseScale?: boolean;
  heatmapShowColorbar?: boolean;
  heatmapColorbarTitle?: string;
  heatmapZsmooth?: "false" | "best" | "fast";
  heatmapShowText?: boolean;
  heatmapTextDecimals?: number;
}

export function getHeatmapColorMode(mode: unknown): HeatmapColorMode {
  return mode === "threshold" || mode === "presence" ? mode : "continuous";
}

export function orderedHeatmapThresholds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const finite = value.filter(
    (cut: unknown): cut is number => typeof cut === "number" && Number.isFinite(cut),
  );
  return [...new Set(finite)].sort((a, b) => a - b);
}

export function defaultHeatmapCutPoint(range: HeatmapValueRange | undefined): number {
  if (!range) return 0;
  const [minimum, maximum] = range;
  const midpoint = minimum / 2 + maximum / 2;
  const rounded = Math.round(midpoint);
  if (rounded > minimum && rounded <= maximum) return rounded;
  return midpoint > minimum ? midpoint : maximum;
}
