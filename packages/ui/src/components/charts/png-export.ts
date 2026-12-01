import type { Config, Layout, ModeBarButton, ModeBarButtonAny, PlotlyHTMLElement } from "plotly.js";

import { toast } from "../../hooks/use-toast";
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
import { setPngResolution } from "./png-resolution";

const EXPORT_BUTTON = "downloadBrandedPng";
// The light mark is dark teal, which disappears on a dark export.
const LOGO_LIGHT = "/openJII_logo_RGB_horizontal_green_yellow_trimmed.svg";
const LOGO_DARK = "/openJII_logo_RGB_horizontal_yellow_transparentBG.png";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load the chart export image."));
    image.src = src;
  });
}

export type PreparePngLayout = (
  layout: Partial<Layout>,
  width: number,
  height: number,
) => Partial<Layout>;

type PngExportOptions = NonNullable<Config["toImageButtonOptions"]> & {
  caption?: FigureCaption;
  dpi?: number;
};

export async function downloadBrandedPng(
  graph: PlotlyHTMLElement,
  options: PngExportOptions = {},
  prepareLayout?: PreparePngLayout,
): Promise<void> {
  const blob = await renderBrandedPng(graph, options, prepareLayout);
  downloadChartImage(blob, `${options.filename || "plot"}.png`);
}

export async function renderBrandedPng(
  graph: PlotlyHTMLElement,
  options: PngExportOptions = {},
  prepareLayout?: PreparePngLayout,
): Promise<Blob> {
  const { Plotly } = await import("./plotly-runtime");
  const width = options.width ?? graph.layout?.width ?? graph.clientWidth;
  const height = options.height ?? graph.layout?.height ?? graph.clientHeight;
  const figure = prepareLayout
    ? {
        data: graph.data,
        layout: prepareLayout(graph.layout, width, height),
        // Plotly stores the current locale and render options in the graph context.
        config: (graph as PlotlyHTMLElement & { _context?: Partial<Config> })._context,
      }
    : graph;
  const chartImage = Plotly.toImage(figure, {
    format: "png",
    width: prepareLayout ? width : (options.width ?? null),
    height: prepareLayout ? height : (options.height ?? null),
    scale: options.scale ?? 1,
  }).then(loadImage);
  return addPngFooter(chartImage, options);
}

export async function renderBrandedPngFromSvg(
  markup: string,
  options: PngExportOptions,
): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
  try {
    return await addPngFooter(loadImage(url), options, options.scale);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function addPngFooter(
  chartImage: Promise<HTMLImageElement>,
  options: PngExportOptions,
  imageScale = 1,
): Promise<Blob> {
  const isDark = document.documentElement.classList.contains("dark");
  const [chart, logo] = await Promise.all([chartImage, loadImage(isDark ? LOGO_DARK : LOGO_LIGHT)]);

  const canvas = document.createElement("canvas");
  const chartWidth = Math.floor(chart.naturalWidth * imageScale);
  const chartHeight = Math.floor(chart.naturalHeight * imageScale);
  const logoWidth = Math.round(Math.min(chartWidth * 0.18, chartHeight * 0.4));
  const logoHeight = Math.round((logoWidth * logo.naturalHeight) / logo.naturalWidth);
  const padding = Math.max(1, Math.round(logoWidth * 0.1));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image export is unavailable in this browser.");

  const scale = options.scale ?? 1;
  const captionLines = options.caption
    ? getCaptionLines(context, options.caption, chartWidth, scale)
    : [];
  const captionHeight = captionLines.length ? Math.ceil(getCaptionHeight(captionLines) * scale) : 0;
  canvas.width = chartWidth;
  canvas.height = chartHeight + captionHeight + logoHeight + padding * 2;

  // The footer carries the chart's own background, sampled from its corner, so
  // it continues the export instead of banding it white on a dark theme.
  context.drawImage(chart, 0, 0, chartWidth, chartHeight);
  const [r = 255, g = 255, b = 255, a = 255] = context.getImageData(0, 0, 1, 1).data;
  context.fillStyle = `rgba(${r},${g},${b},${a / 255})`;
  context.fillRect(0, chartHeight, canvas.width, canvas.height - chartHeight);
  if (captionLines.length) {
    const brightness = (r * 0.299 + g * 0.587 + b * 0.114) * (a / 255) + (255 - a);
    context.fillStyle = brightness < 128 ? "#ffffff" : "#000000";
    context.font = `${CAPTION_FONT_SIZE * scale}px ${CAPTION_FONT_FAMILY}`;
    captionLines.forEach((line, index) => {
      const x = CAPTION_PADDING * scale;
      const y =
        chartHeight + (CAPTION_PADDING + CAPTION_FONT_SIZE + index * CAPTION_LINE_HEIGHT) * scale;
      context.fillText(line, x, y);
    });
  }
  context.drawImage(
    logo,
    canvas.width - logoWidth - padding,
    chartHeight + captionHeight + padding,
    logoWidth,
    logoHeight,
  );

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("Could not encode the chart as a PNG."));
    }, "image/png");
  });
  return options.dpi ? setPngResolution(blob, options.dpi) : blob;
}

export function withBrandedPngExport(
  config: Partial<Config>,
  getPrepareLayout?: () => PreparePngLayout | undefined,
): Partial<Config> {
  const options = config.toImageButtonOptions;
  const isBranded = (item: ModeBarButtonAny) =>
    typeof item !== "string" && item.name === EXPORT_BUTTON;
  if (options?.format && options.format !== "png") {
    if (config.modeBarButtons && config.modeBarButtons.length > 0) {
      return {
        ...config,
        modeBarButtons: config.modeBarButtons.map((group) =>
          group.map((item) => (isBranded(item) ? "toImage" : item)),
        ),
      };
    }
    if (!config.modeBarButtonsToAdd?.some(isBranded)) return config;
    return {
      ...config,
      modeBarButtonsToAdd: config.modeBarButtonsToAdd.filter((item) => !isBranded(item)),
      modeBarButtonsToRemove: config.modeBarButtonsToRemove?.filter((item) => item !== "toImage"),
    };
  }

  let exporting = false;
  const button: ModeBarButton = {
    name: EXPORT_BUTTON,
    title: "Download plot as a PNG",
    // Plotly camera icon, kept inline to avoid loading Plotly until export.
    icon: {
      width: 1000,
      height: 1000,
      path: "m500 450c-83 0-150-67-150-150 0-83 67-150 150-150 83 0 150 67 150 150 0 83-67 150-150 150z m400 150h-120c-16 0-34 13-39 29l-31 93c-6 15-23 28-40 28h-340c-16 0-34-13-39-28l-31-94c-6-15-23-28-40-28h-120c-55 0-100-45-100-100v-450c0-55 45-100 100-100h800c55 0 100 45 100 100v450c0 55-45 100-100 100z m-400-550c-138 0-250 112-250 250 0 138 112 250 250 250 138 0 250-112 250-250 0-138-112-250-250-250z m365 380c-19 0-35 16-35 35 0 19 16 35 35 35 19 0 35-16 35-35 0-19-16-35-35-35z",
      transform: "matrix(1 0 0 -1 0 850)",
    },
    click: async (graph) => {
      if (exporting) return;
      exporting = true;
      try {
        await downloadBrandedPng(graph, options, getPrepareLayout?.());
      } catch {
        toast({
          variant: "destructive",
          description: "Could not download the chart image. Please try again.",
        });
      } finally {
        exporting = false;
      }
    },
  };
  const replace = (item: ModeBarButtonAny) =>
    item === "toImage" || (typeof item !== "string" && item.name === EXPORT_BUTTON) ? button : item;

  if (config.modeBarButtons && config.modeBarButtons.length > 0) {
    return { ...config, modeBarButtons: config.modeBarButtons.map((group) => group.map(replace)) };
  }

  const additions = config.modeBarButtonsToAdd ?? [];
  const hasExport = additions.some(isBranded);
  if (config.modeBarButtonsToRemove?.includes("toImage") && !hasExport) return config;

  return {
    ...config,
    modeBarButtonsToRemove: Array.from(
      new Set([...(config.modeBarButtonsToRemove ?? []), "toImage"]),
    ),
    modeBarButtonsToAdd: hasExport ? additions.map(replace) : [...additions, button],
  };
}
