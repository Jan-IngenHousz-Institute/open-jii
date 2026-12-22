import type { ExperimentChartType } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import {
  isSlopedReferenceLine,
  supportsSlopedReferenceLines,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { ReferenceLineSpec } from "@repo/ui/components/charts/types";

export interface ColorEncodingOptions {
  colorMode?: "continuous" | "categorical";
  colorMap?: Record<string, string>;
  markerShapePerGroup?: boolean;
}

export interface BarChartOptions {
  orientation?: "v" | "h";
  barmode?: "group" | "stack" | "overlay" | "relative";
  barnorm?: "" | "fraction" | "percent";
  bargap?: number;
  bargroupgap?: number;
}

/** Small-multiples / facet grid options. Drives `layout.grid` + numbered axes. */
export interface FacetOptions {
  facetColumns?: number;
  facetSharedX?: boolean;
  facetSharedY?: boolean;
  facetRowOrder?: "top-to-bottom" | "bottom-to-top";
  facetSharedXTitle?: boolean;
  facetSharedYTitle?: boolean;
}

export type ReferenceLine = Exclude<ReferenceLineSpec, { value: string }>;

export interface ReferenceLinesOptions {
  referenceLines?: ReferenceLine[];
}

export function configWithSupportedReferenceLines<
  T extends ReferenceLinesOptions | Record<string, unknown> | undefined,
>(chartType: ExperimentChartType, config: T): T {
  if (supportsSlopedReferenceLines(chartType) || !Array.isArray(config?.referenceLines))
    return config;
  const lines: readonly unknown[] = config.referenceLines;
  const referenceLines = lines.filter((line) => !isSlopedReferenceLine(line));
  return referenceLines.length === lines.length ? config : { ...config, referenceLines };
}

/** Error-bar appearance. Attached to any cartesian series via `DataSourceConfig.errorColumn`. */
export interface ErrorBarChartOptions {
  errorBarThickness?: number;
  errorBarCapWidth?: number;
}

/** Styling for the secondary Y axis, active when any series has `axis: "secondary"`. */
export interface SecondaryAxisOptions {
  y2AxisTitle?: string;
  y2AxisType?: "linear" | "log" | "date" | "category";
}
