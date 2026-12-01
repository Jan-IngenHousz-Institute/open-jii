import type { ModeBarButton, PlotlyHTMLElement } from "plotly.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "../../../hooks/use-toast";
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

  function encodePng() {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => {
      const blob = new Blob([png], { type: "image/png" });
      callback(Object.assign(blob, { arrayBuffer: () => readBlob(blob) }));
    });
  }

  it.each([
    [150, 0x679fd252],
    [300, 0x78a53f76],
    [600, 0x14944341],
  ] as const)(
    "exports at %i dpi using the chart's current dimensions",
    async (dpi, expectedCrc) => {
      encodePng();
      const blob = await renderChartFigure(graph, { format: "png", dpi, caption });
      expect(toImage).toHaveBeenCalledWith(graph, {
        format: "png",
        width: null,
        height: null,
        scale: dpi / 96,
      });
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
        annotations: [{ text: "note", font: { family: "var(--missing-font)" } }],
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
          annotations: [{ text: "note", font: { family: "sans-serif" } }],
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
    expect(toImage).toHaveBeenLastCalledWith(graph, {
      format: "svg",
      width: null,
      height: null,
      imageDataOnly: true,
    });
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

  it("keeps every URL segment intact and fits the longest one on a narrow SVG", async () => {
    toImage.mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320"/>');
    const id = "012a3334-86a3-46fb-91a6-f7082d138ced";
    const caption = { name: "Yield", url: `https://openjii.org/analysis/visualizations/${id}` };
    const image = await renderChartFigure(graph, { format: "svg", caption });
    const svg = new DOMParser().parseFromString(
      new TextDecoder().decode(await readBlob(image)),
      "image/svg+xml",
    );
    const rows = [...svg.querySelectorAll("tspan")];

    expect(rows.map((row) => row.textContent)).toEqual([
      "Yield ·",
      "https://openjii.org/",
      "analysis/",
      "visualizations/",
      id,
    ]);
    expect(Number(rows.at(-1)?.getAttribute("font-size"))).toBeGreaterThan(0);
    expect(Number(rows.at(-1)?.getAttribute("font-size"))).toBeLessThan(12);
    expect(rows.at(-2)?.hasAttribute("font-size")).toBe(false);
  });
});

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
