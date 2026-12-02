import type { Config, PlotlyHTMLElement, RootOrData } from "plotly.js";

import {
  CAPTION_FONT_FAMILY,
  CAPTION_FONT_SIZE,
  CAPTION_LINE_HEIGHT,
  CAPTION_PADDING,
  getCaptionHeight,
  getCaptionLines,
} from "./figure-caption.ts";
import type { FigureNotes } from "./figure-caption.ts";
import { FIGURE_SCREEN_DPI, PngFigureAllocationError } from "./figure-export.ts";
import type { FigureExportOptions, FigureSize } from "./figure-export.ts";
import { resolveFigureFonts } from "./figure-fonts.ts";
import {
  expandFigureLegend,
  getOverflowingLegend,
  measureExpandedFigure,
} from "./figure-legend.ts";
import { EMPTY_CANVAS_DATA_URL, loadPngLogo, prepareBrandedFigurePng } from "./png-export.ts";
import type { PrepareImageLayout } from "./png-export.ts";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const MAX_GL_PIXEL_RATIO = 4;

type LiveGraph = PlotlyHTMLElement & {
  _fullLayout?: FigureSize;
  _context?: Partial<Config>;
};

export async function renderChartFigure(
  graph: LiveGraph,
  options: FigureExportOptions,
  prepareImageLayout?: PrepareImageLayout,
): Promise<Blob> {
  const png = options.format === "png" ? { options, logo: await loadPngLogo() } : undefined;
  const overflowingLegend = getOverflowingLegend(graph);
  const size = {
    width: graph._fullLayout?.width ?? graph.layout.width ?? graph.clientWidth,
    height: graph._fullLayout?.height ?? graph.layout.height ?? graph.clientHeight,
  };
  const renderPng =
    png &&
    prepareBrandedFigurePng(
      measureExpandedFigure(graph, size, overflowingLegend),
      png.logo,
      png.options,
    );
  const glPixelRatio =
    options.format === "png" ? options.dpi / FIGURE_SCREEN_DPI : MAX_GL_PIXEL_RATIO;
  const snapshot = prepareSnapshot(
    graph,
    size,
    Math.min(MAX_GL_PIXEL_RATIO, glPixelRatio),
    prepareImageLayout,
  );

  const { Plotly } = await import("./plotly-runtime.ts");
  const snapshotOptions = {
    format: "svg",
    width: null,
    height: null,
    imageDataOnly: true,
  } as const;
  const markup = await Plotly.toImage(snapshot, snapshotOptions);
  if (renderPng && markup === EMPTY_CANVAS_DATA_URL) throw new PngFigureAllocationError();
  const hasNotes = Boolean(options.caption || options.truncationNotice);
  if (options.format === "svg" && !overflowingLegend && !hasNotes) {
    return new Blob([markup], { type: "image/svg+xml" });
  }

  const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.namespaceURI !== SVG_NAMESPACE) throw new Error("Could not read the chart SVG.");

  if (overflowingLegend) expandFigureLegend(svg, overflowingLegend);
  if (renderPng) {
    return renderPng(svg);
  }
  if (hasNotes) appendSvgCaption(svg, options);
  return new Blob([new XMLSerializer().serializeToString(doc)], { type: "image/svg+xml" });
}

function prepareSnapshot(
  graph: LiveGraph,
  size: FigureSize,
  plotGlPixelRatio: number,
  prepareImageLayout?: PrepareImageLayout,
): RootOrData {
  const layout = prepareImageLayout?.(graph.layout, graph) ?? graph.layout;
  return {
    data: structuredClone(graph.data),
    layout: { ...resolveFigureFonts(layout), ...size },
    config: { ...graph._context, plotGlPixelRatio },
  };
}

function appendSvgCaption(svg: Element, notes: FigureNotes): void {
  const doc = svg.ownerDocument;
  const width = Number(svg.getAttribute("width"));
  const height = Number(svg.getAttribute("height"));
  const context = document.createElement("canvas").getContext("2d");
  if (!width || !height || !context) {
    throw new Error("Could not add the chart caption to the SVG.");
  }

  const lines = getCaptionLines(context, notes, width);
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
    if (line.fontSize < CAPTION_FONT_SIZE) row.setAttribute("font-size", String(line.fontSize));
    row.setAttribute(
      "y",
      String(height + CAPTION_PADDING + CAPTION_FONT_SIZE + index * CAPTION_LINE_HEIGHT),
    );
    row.textContent = line.text;
    text.append(row);
  });
  svg.append(text);
}
