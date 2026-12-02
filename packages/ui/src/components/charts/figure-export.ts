import { downloadChartImage } from "./download-chart-image";
import type { FigureNotes } from "./figure-caption";

// The dialog is server-rendered. The Plotly renderer stays behind the chart's client-only boundary.
export const FIGURE_RESOLUTIONS = [150, 300, 600] as const;
export const FIGURE_SCREEN_DPI = 96;
export type FigureResolution = (typeof FIGURE_RESOLUTIONS)[number];
export type FigureFormat = "png" | "svg";
export interface FigureSize {
  width: number;
  height: number;
}

export type FigureExportOptions = ({ format: "png"; dpi: FigureResolution } | { format: "svg" }) &
  FigureNotes;

export class PngFigureTooLargeError extends Error {
  constructor(readonly lowerDpi: FigureResolution | undefined) {
    super(
      lowerDpi
        ? `This PNG is too large. Use ${lowerDpi} dpi or SVG.`
        : "This PNG is too large. Use SVG.",
    );
  }
}

export class PngFigureAllocationError extends Error {
  constructor(cause?: unknown) {
    super("Could not encode the chart as a PNG at this size. Try a lower resolution or SVG.", {
      cause,
    });
  }
}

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
