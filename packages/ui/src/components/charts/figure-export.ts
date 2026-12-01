import type { PlotlyHTMLElement } from "plotly.js";

import { downloadChartImage } from "./download-chart-image";
import {
  CAPTION_FONT_FAMILY,
  CAPTION_FONT_SIZE,
  CAPTION_LINE_HEIGHT,
  CAPTION_PADDING,
  getCaptionHeight,
  getCaptionLines,
} from "./figure-caption";
import type { FigureCaption } from "./figure-caption";
import { expandFigureLegend, getOverflowingLegend } from "./figure-legend";
import { renderBrandedPng, renderBrandedPngFromSvg } from "./png-export";

export const FIGURE_RESOLUTIONS = [150, 300, 600] as const;
export type FigureResolution = (typeof FIGURE_RESOLUTIONS)[number];
export type FigureFormat = "png" | "svg";
export type FigureExportOptions = ({ format: "png"; dpi: FigureResolution } | { format: "svg" }) & {
  caption?: FigureCaption;
};

export interface ChartFigureSource {
  render: (options: FigureExportOptions) => Promise<Blob>;
}

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

export async function renderChartFigure(
  graph: PlotlyHTMLElement,
  options: FigureExportOptions,
): Promise<Blob> {
  const overflowingLegend = getOverflowingLegend(graph);
  const pngOptions =
    options.format === "png"
      ? { dpi: options.dpi, scale: options.dpi / 96, caption: options.caption }
      : undefined;
  if (pngOptions && !overflowingLegend) {
    return renderBrandedPng(graph, pngOptions);
  }

  const { Plotly } = await import("./plotly-runtime");
  const snapshotOptions = {
    format: "svg",
    width: null,
    height: null,
    imageDataOnly: true,
  } as const;
  const markup = await Plotly.toImage(graph, snapshotOptions);
  if (!overflowingLegend && !options.caption) {
    return new Blob([markup], { type: "image/svg+xml" });
  }

  const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.namespaceURI !== SVG_NAMESPACE) throw new Error("Could not read the chart SVG.");

  if (overflowingLegend) expandFigureLegend(svg, overflowingLegend);
  if (pngOptions)
    return renderBrandedPngFromSvg(new XMLSerializer().serializeToString(doc), pngOptions);
  if (options.caption) appendSvgCaption(svg, options.caption);
  return new Blob([new XMLSerializer().serializeToString(doc)], { type: "image/svg+xml" });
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

function appendSvgCaption(svg: Element, caption: FigureCaption): void {
  const doc = svg.ownerDocument;
  const width = Number(svg.getAttribute("width"));
  const height = Number(svg.getAttribute("height"));
  const context = document.createElement("canvas").getContext("2d");
  if (!width || !height || !context) {
    throw new Error("Could not add the chart caption to the SVG.");
  }

  const lines = getCaptionLines(context, caption, width);
  const captionHeight = getCaptionHeight(lines);
  svg.setAttribute("height", String(height + captionHeight));
  svg.setAttribute("viewBox", `0 0 ${width} ${height + captionHeight}`);
  const background = doc.createElementNS(SVG_NAMESPACE, "rect");
  background.setAttribute("y", String(height));
  background.setAttribute("width", String(width));
  background.setAttribute("height", String(captionHeight));
  background.setAttribute("fill", "#ffffff");
  svg.append(background);

  const text = doc.createElementNS(SVG_NAMESPACE, "text");
  text.setAttribute("font-family", CAPTION_FONT_FAMILY);
  text.setAttribute("font-size", String(CAPTION_FONT_SIZE));
  lines.forEach((line, index) => {
    const row = doc.createElementNS(SVG_NAMESPACE, "tspan");
    row.setAttribute("x", String(CAPTION_PADDING));
    row.setAttribute(
      "y",
      String(height + CAPTION_PADDING + CAPTION_FONT_SIZE + index * CAPTION_LINE_HEIGHT),
    );
    row.textContent = line;
    text.append(row);
  });
  svg.append(text);
}
