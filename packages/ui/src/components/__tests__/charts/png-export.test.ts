import type { ModeBarButton, PlotlyHTMLElement } from "plotly.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "../../../hooks/use-toast";
import { PngFigureAllocationError, downloadChartFigure } from "../../charts/figure-export";
import { renderChartFigure } from "../../charts/figure-renderer";
import { downloadBrandedPng, withBrandedPngExport } from "../../charts/png-export";
import type { PreparePngLayout } from "../../charts/png-export";
import { createPlotlyConfig } from "../../charts/utils";

const { toImage } = vi.hoisted(() => ({ toImage: vi.fn() }));
vi.mock("../../charts/plotly-runtime", () => ({ Plotly: { toImage } }));
vi.mock("../../../hooks/use-toast", () => ({ toast: vi.fn() }));

const graph = document.createElement("div") as unknown as PlotlyHTMLElement;
const drawImage = vi.fn();
const fillRect = vi.fn();
const fillText = vi.fn();
const requestedSrcs: string[] = [];
let cornerPixel: number[];
let context: {
  canvas: HTMLCanvasElement;
  drawImage: typeof drawImage;
  fillRect: typeof fillRect;
  fillText: typeof fillText;
  measureText: (text: string) => { width: number };
  fillStyle: string;
  getImageData: () => { data: Uint8ClampedArray };
};
let canvas: HTMLCanvasElement;
let downloaded: { name: string; href: string } | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  downloaded = undefined;
  requestedSrcs.length = 0;
  cornerPixel = [255, 255, 255, 255];
  toImage.mockResolvedValue("data:image/png;base64,chart");
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 2400;
      naturalHeight = 1600;
      onload?: () => void;
      set src(value: string) {
        requestedSrcs.push(value);
        if (value.includes("openJII")) {
          this.naturalWidth = 414;
          this.naturalHeight = 122;
        }
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    canvas = this;
    context = {
      canvas: this,
      drawImage,
      fillRect,
      fillText,
      measureText: (text: string) => ({ width: text.length * 8 }),
      fillStyle: "",
      getImageData: () => ({ data: Uint8ClampedArray.from(cornerPixel) }),
    };
    return context as unknown as CanvasRenderingContext2D;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
    callback(new Blob(["png"], { type: "image/png" }));
  });
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:chart");
      static revokeObjectURL = vi.fn();
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloaded = { name: this.download, href: this.href };
  });
});

afterEach(() => {
  document.documentElement.classList.remove("dark");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("branded PNG export", () => {
  it("preserves the chart pixels and adds a scaled logo in a separate footer", async () => {
    await downloadBrandedPng(graph, {
      width: 1200,
      height: 800,
      scale: 2,
      filename: "field-trial",
    });

    expect(toImage).toHaveBeenCalledWith(graph, {
      format: "png",
      width: 1200,
      height: 800,
      scale: 2,
    });
    expect(canvas.width).toBe(2400);
    expect(canvas.height).toBe(1813);
    expect(drawImage).toHaveBeenNthCalledWith(1, expect.anything(), 0, 0, 2400, 1600);
    expect(fillRect).toHaveBeenCalledWith(0, 1600, 2400, 213);
    expect(drawImage).toHaveBeenNthCalledWith(2, expect.anything(), 1925, 1643, 432, 127);
    expect(downloaded).toEqual({ name: "field-trial.png", href: "blob:chart" });
    expect(document.querySelector("a[download]")).toBeNull();
  });

  it("passes a resized figure to Plotly without replacing the live layout", async () => {
    const live = Object.assign(graph, {
      layout: { xaxis: { domain: [0.3, 0.7] } },
      data: [{ y: [1, 2] }],
    });
    await downloadBrandedPng(live, { width: 1200, height: 800 }, (layout, width) => ({
      ...layout,
      xaxis: { domain: [0.1, 0.9] },
      width,
    }));
    expect(toImage).toHaveBeenCalledWith(
      { data: live.data, layout: { xaxis: { domain: [0.1, 0.9] }, width: 1200 } },
      { format: "png", width: 1200, height: 800, scale: 1 },
    );
    expect(live.layout.xaxis.domain).toEqual([0.3, 0.7]);
  });

  it("continues the chart's own background under the footer instead of a white band", async () => {
    cornerPixel = [17, 24, 39, 255];

    await downloadBrandedPng(graph);

    expect(context.fillStyle).toBe("rgba(17,24,39,1)");
  });

  it("swaps to the light mark on a dark theme, where the teal one would vanish", async () => {
    document.documentElement.classList.add("dark");

    await downloadBrandedPng(graph);

    expect(requestedSrcs).toContain("/openJII_logo_RGB_horizontal_yellow_transparentBG.png");
    expect(requestedSrcs).not.toContain("/openJII_logo_RGB_horizontal_green_yellow_trimmed.svg");
  });

  it("uses the graph dimensions when none are configured", async () => {
    await downloadBrandedPng(graph);
    expect(toImage).toHaveBeenCalledWith(graph, {
      format: "png",
      width: null,
      height: null,
      scale: 1,
    });
    expect(downloaded?.name).toBe("plot.png");
  });

  it("rejects a failed PNG encoding without starting a download", async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => callback(null));
    await expect(downloadBrandedPng(graph)).rejects.toThrow("Could not encode");
    expect(downloaded).toBeUndefined();
  });

  it("reports export failure and permits retry", async () => {
    const config = withBrandedPngExport({ toImageButtonOptions: { format: "png" } });
    const button = config.modeBarButtonsToAdd?.[0] as ModeBarButton;
    toImage.mockRejectedValueOnce(new Error("snapshot failed"));
    await button.click(graph, new MouseEvent("click"));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
    expect(downloaded).toBeUndefined();
    await button.click(graph, new MouseEvent("click"));
    expect(downloaded?.name).toBe("plot.png");
  });

  it("reads the current layout preparation each time the same button is clicked", async () => {
    let prepare: PreparePngLayout | undefined;
    const config = withBrandedPngExport(
      { toImageButtonOptions: { width: 1200, height: 800 } },
      () => prepare,
    );
    const button = config.modeBarButtonsToAdd?.[0] as ModeBarButton;
    await button.click(graph, new MouseEvent("click"));
    expect(toImage).toHaveBeenLastCalledWith(graph, expect.anything());

    prepare = (layout, width) => ({ ...layout, width });
    await button.click(graph, new MouseEvent("click"));
    expect(toImage).toHaveBeenLastCalledWith(
      expect.objectContaining({ layout: expect.objectContaining({ width: 1200 }) }),
      expect.anything(),
    );
  });

  it("preserves other modebar controls when branding is applied again", () => {
    const custom: ModeBarButton = { name: "custom", title: "Custom", icon: "", click: vi.fn() };
    const config = withBrandedPngExport(createPlotlyConfig({ downloadFilename: "measurements" }));
    const twice = withBrandedPngExport({
      ...config,
      modeBarButtonsToAdd: [...config.modeBarButtonsToAdd!, custom],
    });
    expect(twice.modeBarButtonsToRemove).toContain("toImage");
    expect(twice.modeBarButtonsToAdd).toHaveLength(2);
    expect(twice.modeBarButtonsToAdd?.[1]).toBe(custom);
    expect(twice.toImageButtonOptions?.filename).toBe("measurements");
  });

  it("respects a removed download button and custom button groups", () => {
    const removed = { modeBarButtonsToRemove: ["toImage" as const] };
    expect(withBrandedPngExport(removed)).toBe(removed);
    const config = withBrandedPngExport({ modeBarButtons: [["zoom2d", "toImage"], ["pan2d"]] });
    expect(config.modeBarButtons).toEqual([
      ["zoom2d", expect.objectContaining({ name: "downloadBrandedPng" })],
      ["pan2d"],
    ]);
  });

  it("keeps non-PNG exports native, including a format override after shared config creation", () => {
    const svg = { toImageButtonOptions: { format: "svg" as const } };
    expect(withBrandedPngExport(svg)).toBe(svg);
    const config = withBrandedPngExport({ ...createPlotlyConfig({}), ...svg });
    expect(config.modeBarButtonsToAdd ?? []).toEqual([]);
    expect(config.modeBarButtonsToRemove).not.toContain("toImage");
  });
});

describe("chart figures", () => {
  const graph = Object.assign(document.createElement("div"), {
    data: [{ y: [1, 2] }],
    layout: {},
    _fullLayout: { width: 640, height: 400 },
    _context: { plotGlPixelRatio: 1 },
  }) as unknown as PlotlyHTMLElement;
  const png = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aez8AAAAASUVORK5CYII=",
    ),
    (character) => character.charCodeAt(0),
  );
  const caption = {
    name: "Yield <A> & <B>",
    url: "https://openjii.org/charts/1",
  };

  beforeEach(() => {
    toImage.mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"/>');
  });

  function encodePng(bytes: BlobPart = png) {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => {
      const blob = new Blob([bytes], { type: "image/png" });
      callback(Object.assign(blob, { arrayBuffer: () => readBlob(blob) }));
    });
  }

  it.each([
    ["Field A/B?", "Field A_B_.svg"],
    ["   ", "chart.svg"],
  ])("downloads an SVG under a usable filename for %j", async (name, filename) => {
    const blob = new Blob(["<svg/>"], { type: "image/svg+xml" });
    await downloadChartFigure({ render: () => Promise.resolve(blob) }, name, { format: "svg" });

    expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
    expect(downloaded).toEqual({ name: filename, href: "blob:chart" });
  });

  it.each([
    [150, 0x679fd252],
    [300, 0x78a53f76],
    [600, 0x14944341],
  ] as const)(
    "exports at %i dpi using the chart's current dimensions",
    async (dpi, expectedCrc) => {
      encodePng();
      const blob = await renderChartFigure(graph, { format: "png", dpi, caption });
      expect(toImage).toHaveBeenCalledExactlyOnceWith(
        {
          data: graph.data,
          layout: { width: 640, height: 400 },
          config: { plotGlPixelRatio: Math.min(4, dpi / 96) },
        },
        { format: "svg", width: null, height: null, imageDataOnly: true },
      );
      expect(canvas.width).toBe(Math.floor((640 * dpi) / 96));
      expect(fillText).toHaveBeenCalledWith(
        `${caption.name} · ${caption.url}`,
        expect.any(Number),
        expect.any(Number),
      );
      const data = await readBlob(blob);
      const view = new DataView(data);
      const chunks = String.fromCharCode(...new Uint8Array(data));
      const typeOffset = chunks.indexOf("pHYs");
      const pixelsPerMeter = Math.round(dpi / 0.0254);
      expect(view.getUint32(typeOffset + 4)).toBe(pixelsPerMeter);
      expect(view.getUint32(typeOffset + 8)).toBe(pixelsPerMeter);
      expect(view.getUint8(typeOffset + 12)).toBe(1);
      expect(view.getUint32(typeOffset + 13)).toBe(expectedCrc);
      expect(chunks.indexOf("IDAT")).toBeGreaterThan(typeOffset);
    },
  );

  it("replaces the encoder's PNG density with the requested dpi", async () => {
    encodePng();
    const first = await renderChartFigure(graph, { format: "png", dpi: 150 });
    const encoded = await readBlob(first);
    encodePng(encoded);

    const second = await renderChartFigure(graph, { format: "png", dpi: 600 });
    const updated = await readBlob(second);
    const chunkType = String.fromCharCode(...new Uint8Array(updated));
    const density = chunkType.indexOf("pHYs");

    expect(updated.byteLength).toBe(encoded.byteLength);
    expect(density).toBe(chunkType.lastIndexOf("pHYs"));
    expect(new DataView(updated).getUint32(density + 4)).toBe(23622);
  });

  it.each([
    ["RangeError", new RangeError("Invalid time zone specified: Invalid/Zone")],
    [
      "InvalidStateError",
      new DOMException("Could not read the DOM selection.", "InvalidStateError"),
    ],
  ])("preserves an unrelated %s from the Plotly snapshot", async (_name, error) => {
    toImage.mockRejectedValueOnce(error);

    await expect(renderChartFigure(graph, { format: "png", dpi: 150 })).rejects.toBe(error);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("reports a size refusal when creating the PNG canvas context fails", async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementationOnce(() => {
      throw new RangeError("Could not allocate the canvas context");
    });

    await expect(renderChartFigure(graph, { format: "png", dpi: 600 })).rejects.toBeInstanceOf(
      PngFigureAllocationError,
    );
    expect(toImage).not.toHaveBeenCalled();
  });

  it("reports a size refusal when the browser cannot draw the PNG canvas", async () => {
    const cause = new DOMException("Canvas exceeds max size.", "InvalidStateError");
    drawImage.mockImplementationOnce(() => {
      throw cause;
    });

    await expect(renderChartFigure(graph, { format: "png", dpi: 600 })).rejects.toMatchObject({
      cause,
      message: "Could not encode the chart as a PNG at this size. Try a lower resolution or SVG.",
    });
    expect(HTMLCanvasElement.prototype.toBlob).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:chart");
  });

  it("reports a size refusal when allocating the PNG canvas raises a RangeError", async () => {
    const cause = new RangeError("Could not allocate the canvas");
    vi.spyOn(HTMLCanvasElement.prototype, "width", "set").mockImplementationOnce(() => {
      throw cause;
    });

    await expect(renderChartFigure(graph, { format: "png", dpi: 600 })).rejects.toBeInstanceOf(
      PngFigureAllocationError,
    );
    expect(drawImage).not.toHaveBeenCalled();
  });

  it("reports a size refusal when the browser returns no encoded PNG", async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => callback(null));

    await expect(renderChartFigure(graph, { format: "png", dpi: 600 })).rejects.toBeInstanceOf(
      PngFigureAllocationError,
    );
    expect(drawImage).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:chart");
  });

  it("reports a size refusal when the PNG encoder throws while allocating", async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce(() => {
      throw new RangeError("Could not allocate the PNG buffer");
    });

    await expect(renderChartFigure(graph, { format: "png", dpi: 600 })).rejects.toBeInstanceOf(
      PngFigureAllocationError,
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:chart");
  });

  it.each([
    "data:,",
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="640" height="400"><image xlink:href="data:,"/></svg>',
  ])("reports a size refusal when Plotly returns an empty bitmap", async (markup) => {
    toImage.mockResolvedValue(markup);

    await expect(renderChartFigure(graph, { format: "png", dpi: 600 })).rejects.toBeInstanceOf(
      PngFigureAllocationError,
    );
    expect(HTMLCanvasElement.prototype.toBlob).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("preserves unrelated canvas failures", async () => {
    const error = new DOMException("The canvas is tainted.", "SecurityError");
    drawImage.mockImplementationOnce(() => {
      throw error;
    });

    await expect(renderChartFigure(graph, { format: "png", dpi: 600 })).rejects.toBe(error);
  });

  it("rejects a PNG that has no image data or density chunk", async () => {
    encodePng(png.slice(0, 33));
    await expect(renderChartFigure(graph, { format: "png", dpi: 300 })).rejects.toThrow(
      "Could not set the PNG resolution.",
    );
  });

  it("uses a light caption on a dark PNG figure", async () => {
    cornerPixel = [17, 24, 39, 255];
    encodePng();

    await renderChartFigure(graph, { format: "png", dpi: 300, caption });

    expect(fillText).toHaveBeenCalledOnce();
    expect(context.fillStyle).toBe("#ffffff");
  });

  it.each([{ format: "svg" }, { format: "png", dpi: 300 }] as const)(
    "resolves font families before rendering $format",
    async (options) => {
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty("--font-sans", "Inter, system-ui");
      rootStyle.setProperty("--figure-test-font", "Arial");
      const layout = {
        font: { family: "var(--font-sans)" },
        title: { font: { family: "var(--font-sans)" } },
        xaxis: { tickfont: { family: "var(--font-sans)" } },
        legend: { font: { family: "var(--figure-test-font)" } },
        annotations: [
          { text: "note", font: { family: "var(--missing-font)" } },
          { text: "label", font: { family: "var(--unused-font, var(--missing-font))" } },
        ],
      };
      const live = Object.assign(document.createElement("div"), {
        data: [{ y: [1, 2] }],
        layout,
        _fullLayout: { width: 480, height: 320 },
      }) as unknown as PlotlyHTMLElement;
      encodePng();
      try {
        await renderChartFigure(live, options);
        const [snapshot] = toImage.mock.lastCall ?? [];
        expect(snapshot.layout).toMatchObject({
          width: 480,
          height: 320,
          font: { family: "Inter, system-ui, sans-serif" },
          title: { font: { family: "Inter, system-ui, sans-serif" } },
          xaxis: { tickfont: { family: "Inter, system-ui, sans-serif" } },
          legend: { font: { family: "Arial, sans-serif" } },
          annotations: [
            { text: "note", font: { family: "sans-serif" } },
            { text: "label", font: { family: "sans-serif" } },
          ],
        });
        expect(JSON.stringify(snapshot.layout)).not.toContain("var(");
        expect(layout.font.family).toBe("var(--font-sans)");
      } finally {
        rootStyle.removeProperty("--font-sans");
        rootStyle.removeProperty("--figure-test-font");
      }
    },
  );

  it("adds an SVG caption outside the plot without rasterizing its contents", async () => {
    const markup =
      '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400"><path id="series" fill="red"/><text>Axis title</text><text>Legend</text></svg>';
    toImage.mockResolvedValue(markup);

    const nativeSvg = await renderChartFigure(graph, { format: "svg" });
    const decoder = new TextDecoder();
    expect(decoder.decode(await readBlob(nativeSvg))).toBe(markup);
    const withCaption = await renderChartFigure(graph, { format: "svg", caption });
    expect(toImage).toHaveBeenLastCalledWith(
      expect.objectContaining({ config: { plotGlPixelRatio: 4 } }),
      { format: "svg", width: null, height: null, imageDataOnly: true },
    );
    const svg = new DOMParser().parseFromString(
      decoder.decode(await readBlob(withCaption)),
      "image/svg+xml",
    ).documentElement;
    expect(svg.getAttribute("width")).toBe("600");
    expect(svg.getAttribute("viewBox")).toBe("0 0 600 432");
    expect(svg.querySelector("#series")?.getAttribute("fill")).toBe("red");
    expect(svg.querySelector("tspan")?.textContent).toBe(`${caption.name} · ${caption.url}`);
    expect(svg.textContent).toContain("Axis title");
    expect(svg.textContent).toContain("Legend");
  });

  it("wraps a long chart name and keeps every URL segment intact on a narrow SVG", async () => {
    toImage.mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320"/>');
    const id = "012a3334-86a3-46fb-91a6-f7082d138ced";
    const caption = {
      name: `Yield ${"A".repeat(30)}`,
      url: `https://openjii.org/analysis/visualizations/${id}`,
    };
    const image = await renderChartFigure(graph, { format: "svg", caption });
    const svg = new DOMParser().parseFromString(
      new TextDecoder().decode(await readBlob(image)),
      "image/svg+xml",
    );
    const rows = [...svg.querySelectorAll("tspan")];

    expect(rows.map((row) => row.textContent)).toEqual([
      "Yield",
      "A".repeat(20),
      `${"A".repeat(10)} ·`,
      "https://openjii.org/",
      "analysis/",
      "visualizations/",
      id,
    ]);
    expect(Number(rows.at(-1)?.getAttribute("font-size"))).toBeGreaterThan(0);
    expect(Number(rows.at(-1)?.getAttribute("font-size"))).toBeLessThan(12);
    expect(rows.at(-2)?.hasAttribute("font-size")).toBe(false);
  });

  it.each([
    ["malformed markup", "<svg", "Could not read the chart SVG."],
    [
      "missing dimensions",
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
      "Could not add the chart caption to the SVG.",
    ],
  ])("rejects a captioned SVG with %s", async (_condition, markup, message) => {
    toImage.mockResolvedValue(markup);
    await expect(renderChartFigure(graph, { format: "svg", caption })).rejects.toThrow(message);
  });

  it.each([
    { position: "above", x: 30, y: 4, width: 100, top: 0, height: 344, plotShift: 84 },
    { position: "below", x: 30, y: 220, width: 100, top: 220, height: 340, plotShift: 0 },
    { position: "right", x: 185, y: 170, width: 44, top: 170, height: 290, plotShift: 0 },
    { position: "left", x: 0, y: 60, width: 20, top: 60, height: 260, plotShift: 0 },
    { position: "inside", x: 45, y: 90, width: 100, top: 268, height: 388, plotShift: 0 },
  ])("expands a scrolling legend $position the plot in an SVG", async (bounds) => {
    toImage.mockResolvedValue(legendSnapshot(bounds));
    const blob = await renderChartFigure(graphWithLegend(), { format: "svg" });
    const svg = await readSvg(blob);

    expect(svg.getAttribute("viewBox")).toBe(`0 0 240 ${bounds.height}`);
    expect(svg.firstElementChild?.getAttribute("height")).toBe(String(bounds.height));
    expect(svg.querySelector(".legend")?.getAttribute("transform")).toBe(
      `translate(${bounds.x},${bounds.top})`,
    );
    expect(svg.querySelector(".legend .bg")?.getAttribute("height")).toBe("119");
    const entries = svg.querySelector(".legend .scrollbox");
    expect(entries?.hasAttribute("clip-path")).toBe(false);
    expect(entries?.hasAttribute("transform")).toBe(false);
    expect(entries?.textContent?.trim().split(/\s+/)).toEqual(["First", "Last"]);
    expect(svg.querySelector(".legend .scrollbar")).toBeNull();
    const plot = svg.querySelector("#plot");
    expect(plot?.getAttribute("d")).toBe("M30 80 L180 180");
    expect(plot?.parentElement?.getAttribute("transform")).toBe(
      bounds.plotShift ? `translate(0,${bounds.plotShift})` : null,
    );
  });

  it("keeps an uncapped SVG legend at its chart dimensions", async () => {
    const markup = legendSnapshot({ x: 30, y: 4, width: 100, lastLabelY: 28 });
    toImage.mockResolvedValue(markup);

    const blob = await renderChartFigure(graphWithLegend(32), { format: "svg" });

    expect(new TextDecoder().decode(await readBlob(blob))).toBe(markup);
  });

  it("rasterizes the expanded SVG legend for PNG", async () => {
    const markup = legendSnapshot({ x: 30, y: 4, width: 100 });
    const graph = graphWithLegend();
    graph.innerHTML = markup;
    toImage.mockResolvedValue(markup);
    encodePng();

    const png = await renderChartFigure(graph, { format: "png", dpi: 300 });
    const snapshot = vi.mocked(URL.createObjectURL).mock.lastCall?.[0];
    if (!(snapshot instanceof Blob)) throw new Error("Missing SVG snapshot.");
    const svg = await readSvg(snapshot);

    expect(png.type).toBe("image/png");
    expect(svg.getAttribute("height")).toBe("344");
    expect(svg.querySelector(".legend .scrollbox")?.hasAttribute("clip-path")).toBe(false);
    expect(requestedSrcs).toContain("blob:chart");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:chart");
  });

  it("checks the snapshot again if the legend reflows after preflight", async () => {
    const graph = graphWithLegend();
    graph.innerHTML = legendSnapshot({ x: 30, y: 4, width: 100 });
    toImage.mockResolvedValue(legendSnapshot({ x: 80_000, y: 4, width: 100 }));

    await expect(renderChartFigure(graph, { format: "png", dpi: 300 })).rejects.toMatchObject({
      lowerDpi: undefined,
    });
    expect(toImage).toHaveBeenCalledOnce();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("rejects an incomplete snapshot of a scrolling legend", async () => {
    toImage.mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="260"/>');
    await expect(renderChartFigure(graphWithLegend(), { format: "svg" })).rejects.toThrow(
      "Could not expand the chart legend.",
    );
  });
});

function graphWithLegend(height = 120): PlotlyHTMLElement {
  return Object.assign(document.createElement("div"), {
    data: [{ y: [1, 2] }],
    layout: { width: 240, height: 260 },
    _fullLayout: {
      _size: { l: 30, t: 80, w: 150, h: 100 },
      showlegend: true,
      legend: { _height: height, _effHeight: 32 },
    },
  }) as unknown as PlotlyHTMLElement;
}

function legendSnapshot({
  x,
  y,
  width,
  lastLabelY = 110,
}: {
  x: number;
  y: number;
  width: number;
  lastLabelY?: number;
}): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="260" viewBox="0 0 240 260">
    <rect width="240" height="260"/>
    <defs><clipPath id="legend-clip"><rect width="${width}" height="31"/></clipPath></defs>
    <path id="plot" d="M30 80 L180 180"/>
    <g class="infolayer">
      <g class="legend" transform="translate(${x},${y})">
        <rect class="bg" y="0.5" width="${width}" height="31"/>
        <g class="scrollbox" clip-path="url(#legend-clip)" transform="translate(0,0)">
          <text y="20">First</text>
          <text y="${lastLabelY}">Last</text>
        </g>
        <rect class="scrollbar" height="0"/>
      </g>
    </g>
  </svg>`;
}

async function readSvg(blob: Blob): Promise<Element> {
  return new DOMParser().parseFromString(
    new TextDecoder().decode(await readBlob(blob)),
    "image/svg+xml",
  ).documentElement;
}

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error("Could not read the export."));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}
