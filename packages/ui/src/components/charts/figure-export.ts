import { downloadChartImage } from "./download-chart-image";
import type { FigureCaption } from "./figure-caption";

// The dialog is server-rendered. The Plotly renderer stays behind the chart's client-only boundary.
export const FIGURE_RESOLUTIONS = [150, 300, 600] as const;
export type FigureResolution = (typeof FIGURE_RESOLUTIONS)[number];
export type FigureFormat = "png" | "svg";
export type FigureExportOptions = ({ format: "png"; dpi: FigureResolution } | { format: "svg" }) & {
  caption?: FigureCaption;
};

export interface ChartFigureSource {
  render: (options: FigureExportOptions) => Promise<Blob>;
}

export async function downloadChartFigure(
  source: ChartFigureSource,
  name: string,
  options: FigureExportOptions,
): Promise<void> {
  const figure = await source.render(options);
  const filename = name.replaceAll(/[\\/:*?"<>|]/g, "_").trim() || "chart";
  downloadChartImage(figure, `${filename}.${options.format}`);
}
