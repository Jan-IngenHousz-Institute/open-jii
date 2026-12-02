import type {
  Config,
  Layout,
  ModeBarButton,
  ModeBarButtonAny,
  PlotlyHTMLElement,
  RootOrData,
} from "plotly.js";

import { toast } from "../../hooks/use-toast.ts";
import { downloadChartImage } from "./download-chart-image.ts";
import {
  CAPTION_FONT_FAMILY,
  CAPTION_FONT_SIZE,
  CAPTION_LINE_HEIGHT,
  CAPTION_PADDING,
  getCaptionHeight,
  getCaptionLines,
} from "./figure-caption.ts";
import type { FigureNotes } from "./figure-caption.ts";
import {
  FIGURE_RESOLUTIONS,
  FIGURE_SCREEN_DPI,
  PngFigureAllocationError,
  PngFigureTooLargeError,
} from "./figure-export.ts";
import type { FigureResolution, FigureSize } from "./figure-export.ts";
import { setPngResolution } from "./png-resolution.ts";

const EXPORT_BUTTON = "downloadBrandedPng";
const PREPARED_EXPORT_BUTTON = "downloadPreparedImage";
// The light mark is dark teal, which disappears on a dark export.
const LOGO_LIGHT = "/openJII_logo_RGB_horizontal_green_yellow_trimmed.svg";
const LOGO_DARK = "/openJII_logo_RGB_horizontal_yellow_transparentBG.png";
const MAX_CANVAS_SIDE = 65_535;
const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";
export const EMPTY_CANVAS_DATA_URL = "data:,";

function loadImage(src: string): Promise<HTMLImageElement> {
  if (src === EMPTY_CANVAS_DATA_URL) return Promise.reject(new PngFigureAllocationError());
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load the chart export image."));
    image.src = src;
  });
}

function callPngCanvas<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (
      error instanceof RangeError ||
      (error instanceof DOMException && error.name === "InvalidStateError")
    ) {
      throw new PngFigureAllocationError(error);
    }
    throw error;
  }
}

export type PreparePngLayout = (
  layout: Partial<Layout>,
  width: number,
  height: number,
) => Partial<Layout>;

export type PrepareImageLayout = (
  layout: Partial<Layout>,
  graph: PlotlyHTMLElement,
) => Partial<Layout>;

function imageFigure(
  graph: PlotlyHTMLElement,
  options: Config["toImageButtonOptions"] | undefined,
  prepareLayout: PreparePngLayout | undefined,
  prepareImageLayout: PrepareImageLayout | undefined,
) {
  const width = options?.width ?? graph.layout?.width ?? graph.clientWidth;
  const height = options?.height ?? graph.layout?.height ?? graph.clientHeight;
  const shouldPrepare = Boolean(prepareLayout || prepareImageLayout);
  const layout = prepareLayout?.(graph.layout, width, height) ?? graph.layout;
  return {
    figure: shouldPrepare
      ? {
          data: graph.data,
          layout: prepareImageLayout?.(layout, graph) ?? layout,
          // Plotly stores the current locale and render options in the graph context.
          config: (graph as PlotlyHTMLElement & { _context?: Partial<Config> })._context,
        }
      : graph,
    width: shouldPrepare ? width : (options?.width ?? null),
    height: shouldPrepare ? height : (options?.height ?? null),
  };
}

type PngExportOptions = NonNullable<Config["toImageButtonOptions"]> &
  FigureNotes & {
    dpi?: number;
  };

export async function downloadBrandedPng(
  graph: PlotlyHTMLElement,
  options: PngExportOptions = {},
  prepareLayout?: PreparePngLayout,
  prepareImageLayout?: PrepareImageLayout,
): Promise<void> {
  const { figure, width, height } = imageFigure(graph, options, prepareLayout, prepareImageLayout);
  const blob = await renderBrandedPng(figure, {
    ...options,
    width: width ?? undefined,
    height: height ?? undefined,
  });
  downloadChartImage(blob, `${options.filename || "plot"}.png`);
}

export async function renderBrandedPng(
  figure: RootOrData,
  options: PngExportOptions,
): Promise<Blob> {
  const { Plotly } = await import("./plotly-runtime.ts");
  const chartImage = Plotly.toImage(figure, {
    format: "png",
    width: options.width ?? null,
    height: options.height ?? null,
    scale: options.scale ?? 1,
  }).then(loadImage);
  const [chart, logo] = await Promise.all([chartImage, loadPngLogo()]);
  const context = getPngContext();
  const size = { width: chart.naturalWidth, height: chart.naturalHeight };
  const layout = getPngLayout(context, size, logo, options, options.scale ?? 1, 1);
  return addPngFooter(context, chart, logo, layout, options.dpi);
}

export function loadPngLogo(): Promise<HTMLImageElement> {
  const isDark = document.documentElement.classList.contains("dark");
  return loadImage(isDark ? LOGO_DARK : LOGO_LIGHT);
}

function getPngContext(): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  const context = callPngCanvas(() => canvas.getContext("2d"));
  if (!context) throw new Error("Image export is unavailable in this browser.");
  return context;
}

function getCanvasLimits() {
  const { userAgent, platform, maxTouchPoints } = navigator;
  const macUserAgent = /\bMacintosh\b/.test(userAgent);
  const isIOS =
    /iPhone|iPad|iPod/.test(userAgent) ||
    ((macUserAgent || platform === "MacIntel") && maxTouchPoints > 0);

  if (!isIOS) {
    const firefox = /Firefox\/(\d+)/.exec(userAgent);
    if (firefox) {
      // Firefox 149 raised the side limit. Gecko aligns RGBA rows to 16 bytes and checks the signed 32-bit allocation size.
      // https://github.com/mozilla-firefox/firefox/blob/FIREFOX_149_0_RELEASE/modules/libpref/init/StaticPrefList.yaml#L6521-L6529
      // https://github.com/mozilla-firefox/firefox/blob/main/gfx/2d/Factory.cpp#L169-L198
      return {
        side: Number(firefox[1]) >= 149 ? MAX_CANVAS_SIDE : 32_767,
        area: Math.floor(0x7fffffff / 4),
        rowAlignment: 4,
      };
    }
    if (/\b(?:Chrome|Chromium|HeadlessChrome)\//.test(userAgent)) {
      // https://chromium.googlesource.com/chromium/src/+/f75a4c7d8963e430a4f3b99c0f1ca3d3476735c6/third_party/blink/renderer/core/html/canvas/canvas_rendering_context_host.cc#92
      return { side: MAX_CANVAS_SIDE, area: 32_768 * 8_192, rowAlignment: 1 };
    }
  }

  // WebKit uses a smaller area budget on iOS. Use it when the platform is ambiguous.
  // https://github.com/WebKit/WebKit/blob/main/Source/WebCore/html/CanvasBase.cpp#L110-L122
  const isDesktopWebKit =
    !isIOS &&
    /AppleWebKit\/.*\bVersion\/.*\bSafari\//.test(userAgent) &&
    ((macUserAgent && maxTouchPoints === 0) || /\bX11;\s*Linux\b/.test(userAgent));
  const area = isDesktopWebKit ? 16_384 * 16_384 : 8_192 * 8_192;
  return { side: MAX_CANVAS_SIDE, area, rowAlignment: 1 };
}

export function prepareBrandedFigurePng(
  size: FigureSize,
  logo: HTMLImageElement,
  options: FigureNotes & { dpi: FigureResolution },
): (svg: Element) => Promise<Blob> {
  const context = getPngContext();
  const limits = getCanvasLimits();
  const layout = checkPngLayout(size);

  function checkPngLayout(chartSize: FigureSize) {
    const layoutForDpi = (dpi: FigureResolution) => {
      const scale = dpi / FIGURE_SCREEN_DPI;
      return getPngLayout(context, chartSize, logo, options, scale, scale);
    };
    const layout = layoutForDpi(options.dpi);
    if (fitsCanvas(layout, limits)) return layout;

    const lowerDpi = [...FIGURE_RESOLUTIONS]
      .reverse()
      .find((dpi) => dpi < options.dpi && fitsCanvas(layoutForDpi(dpi), limits));
    throw new PngFigureTooLargeError(lowerDpi);
  }

  return async (svg) => {
    const width = Number(svg.getAttribute("width"));
    const height = Number(svg.getAttribute("height"));
    // A snapshot can reflow if its resolved fonts differ from the live legend's fonts.
    const finalLayout =
      width === size.width && height === size.height ? layout : checkPngLayout({ width, height });
    const emptyBitmap = Array.from(svg.querySelectorAll("image")).some(
      (image) =>
        image.getAttribute("href") === EMPTY_CANVAS_DATA_URL ||
        image.getAttributeNS(XLINK_NAMESPACE, "href") === EMPTY_CANVAS_DATA_URL,
    );
    if (emptyBitmap) throw new PngFigureAllocationError();
    const markup = new XMLSerializer().serializeToString(svg);
    const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
    try {
      return await addPngFooter(context, await loadImage(url), logo, finalLayout, options.dpi);
    } finally {
      URL.revokeObjectURL(url);
    }
  };
}

function getPngLayout(
  context: CanvasRenderingContext2D,
  size: FigureSize,
  logo: HTMLImageElement,
  notes: FigureNotes,
  scale: number,
  imageScale: number,
) {
  const chartWidth = Math.floor(size.width * imageScale);
  const chartHeight = Math.floor(size.height * imageScale);
  const logoWidth = Math.round(Math.min(chartWidth * 0.18, chartHeight * 0.4));
  const logoHeight = Math.round((logoWidth * logo.naturalHeight) / logo.naturalWidth);
  const padding = Math.max(1, Math.round(logoWidth * 0.1));
  const captionLines = getCaptionLines(context, notes, chartWidth, scale);
  const captionHeight = captionLines.length ? Math.ceil(getCaptionHeight(captionLines) * scale) : 0;
  return {
    scale,
    chartWidth,
    chartHeight,
    logoWidth,
    logoHeight,
    padding,
    captionLines,
    captionHeight,
    height: chartHeight + captionHeight + logoHeight + padding * 2,
  };
}

function fitsCanvas(
  { chartWidth, chartHeight, height }: ReturnType<typeof getPngLayout>,
  { side, area, rowAlignment }: ReturnType<typeof getCanvasLimits>,
): boolean {
  const alignedWidth = Math.ceil(chartWidth / rowAlignment) * rowAlignment;
  return (
    chartWidth > 0 &&
    chartHeight > 0 &&
    chartWidth <= side &&
    height <= side &&
    alignedWidth * height <= area
  );
}

async function addPngFooter(
  context: CanvasRenderingContext2D,
  chart: HTMLImageElement,
  logo: HTMLImageElement,
  layout: ReturnType<typeof getPngLayout>,
  dpi?: number,
): Promise<Blob> {
  const {
    scale,
    chartWidth,
    chartHeight,
    logoWidth,
    logoHeight,
    padding,
    captionLines,
    captionHeight,
  } = layout;
  const canvas = context.canvas;
  callPngCanvas(() => {
    canvas.width = chartWidth;
    canvas.height = layout.height;
    context.drawImage(chart, 0, 0, chartWidth, chartHeight);
  });

  // The footer carries the chart's own background, sampled from its corner, so
  // it continues the export instead of banding it white on a dark theme.
  const { data } = callPngCanvas(() => context.getImageData(0, 0, 1, 1));
  const [r = 255, g = 255, b = 255, a = 255] = data;
  context.fillStyle = `rgba(${r},${g},${b},${a / 255})`;
  callPngCanvas(() => context.fillRect(0, chartHeight, canvas.width, canvas.height - chartHeight));
  if (captionLines.length) {
    const brightness = (r * 0.299 + g * 0.587 + b * 0.114) * (a / 255) + (255 - a);
    context.fillStyle = brightness < 128 ? "#ffffff" : "#000000";
    captionLines.forEach((line, index) => {
      context.font = `${line.fontSize * scale}px ${CAPTION_FONT_FAMILY}`;
      const x = CAPTION_PADDING * scale;
      const y =
        chartHeight + (CAPTION_PADDING + CAPTION_FONT_SIZE + index * CAPTION_LINE_HEIGHT) * scale;
      callPngCanvas(() => context.fillText(line.text, x, y));
    });
  }
  callPngCanvas(() =>
    context.drawImage(
      logo,
      canvas.width - logoWidth - padding,
      chartHeight + captionHeight + padding,
      logoWidth,
      logoHeight,
    ),
  );

  const blob = await new Promise<Blob>((resolve, reject) => {
    callPngCanvas(() =>
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new PngFigureAllocationError());
      }, "image/png"),
    );
  });
  return dpi ? setPngResolution(blob, dpi) : blob;
}

export function withBrandedPngExport(
  config: Partial<Config>,
  getPrepareLayout?: () => PreparePngLayout | undefined,
  getPrepareImageLayout?: () => PrepareImageLayout | undefined,
): Partial<Config> {
  const options = config.toImageButtonOptions;
  const format = options?.format ?? "png";
  const isCustomExport = (item: ModeBarButtonAny) =>
    typeof item !== "string" &&
    (item.name === EXPORT_BUTTON || item.name === PREPARED_EXPORT_BUTTON);
  if (format !== "png" && !getPrepareImageLayout) {
    if (config.modeBarButtons && config.modeBarButtons.length > 0) {
      return {
        ...config,
        modeBarButtons: config.modeBarButtons.map((group) =>
          group.map((item) => (isCustomExport(item) ? "toImage" : item)),
        ),
      };
    }
    if (!config.modeBarButtonsToAdd?.some(isCustomExport)) return config;
    return {
      ...config,
      modeBarButtonsToAdd: config.modeBarButtonsToAdd.filter((item) => !isCustomExport(item)),
      modeBarButtonsToRemove: config.modeBarButtonsToRemove?.filter((item) => item !== "toImage"),
    };
  }

  let exporting = false;
  const button: ModeBarButton = {
    name: format === "png" ? EXPORT_BUTTON : PREPARED_EXPORT_BUTTON,
    title: format === "png" ? "Download plot as a PNG" : "Download plot",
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
        if (format === "png") {
          await downloadBrandedPng(graph, options, getPrepareLayout?.(), getPrepareImageLayout?.());
        } else {
          const { Plotly } = await import("./plotly-runtime.ts");
          const { figure, width, height } = imageFigure(
            graph,
            options,
            getPrepareLayout?.(),
            getPrepareImageLayout?.(),
          );
          const downloadOptions = {
            format,
            width,
            height,
            filename: options?.filename ?? "newplot",
            scale: options?.scale,
          };
          await Plotly.downloadImage(figure, downloadOptions);
        }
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
    item === "toImage" || isCustomExport(item) ? button : item;

  if (config.modeBarButtons && config.modeBarButtons.length > 0) {
    return { ...config, modeBarButtons: config.modeBarButtons.map((group) => group.map(replace)) };
  }

  const additions = config.modeBarButtonsToAdd ?? [];
  const hasExport = additions.some(isCustomExport);
  if (config.modeBarButtonsToRemove?.includes("toImage") && !hasExport) return config;

  return {
    ...config,
    modeBarButtonsToRemove: Array.from(
      new Set([...(config.modeBarButtonsToRemove ?? []), "toImage"]),
    ),
    modeBarButtonsToAdd: hasExport ? additions.map(replace) : [...additions, button],
  };
}
