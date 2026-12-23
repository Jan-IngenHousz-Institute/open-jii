import type { Layout } from "plotly.js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { PlotlyChartConfig } from "../../charts/types";
import type { ReferenceLineSpec } from "../../charts/types";
import {
  applyReferenceLines,
  create3DLayout,
  createBaseLayout,
  createPlotlyConfig,
  createSubplotLayout,
  defaultFacetColumns,
  detectAxisType,
  detectWebGLSupport,
  extendLayoutForFacets,
  getPlotType,
  getRenderer,
  invalidateThemeTokenCache,
  refineAxisType,
  validateDimensions,
} from "../../charts/utils";

/** Tokens this suite stubs, and the sRGB the repo's converter produces for them. */
const FOREGROUND_TOKEN = "oklch(0.245 0.03 195)";
const FOREGROUND_HEX = "#0d2525";
const POPOVER_TOKEN = "oklch(0.99 0.002 195)";
const POPOVER_HEX = "#fafcfc";

// Mock DOM APIs
Object.defineProperty(window, "WebGLRenderingContext", {
  writable: true,
  value: vi.fn(),
});

Object.defineProperty(window, "WebGL2RenderingContext", {
  writable: true,
  value: vi.fn(),
});

// Mock document.createElement
const mockCanvas = {
  getContext: vi.fn(),
};

Object.defineProperty(document, "createElement", {
  writable: true,
  value: vi.fn(() => mockCanvas),
});

describe("utils", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // These set theme tokens on the root; nothing observes that without a chart.
    invalidateThemeTokenCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("detectWebGLSupport", () => {
    it("returns true when WebGL context is available", () => {
      const mockWebGLContext = {
        constructor: { name: "WebGLRenderingContext" },
      };
      mockCanvas.getContext.mockReturnValue(mockWebGLContext);
      Object.setPrototypeOf(mockWebGLContext, WebGLRenderingContext.prototype);

      const result = detectWebGLSupport();
      expect(result).toBe(true);
      expect(document.createElement).toHaveBeenCalledWith("canvas");
      expect(mockCanvas.getContext).toHaveBeenCalledWith("webgl");
    });

    it("returns true when WebGL2 context is available", () => {
      const mockWebGL2Context = {
        constructor: { name: "WebGL2RenderingContext" },
      };
      mockCanvas.getContext
        .mockReturnValueOnce(null) // webgl
        .mockReturnValueOnce(mockWebGL2Context); // experimental-webgl
      Object.setPrototypeOf(mockWebGL2Context, WebGL2RenderingContext.prototype);

      const result = detectWebGLSupport();
      expect(result).toBe(true);
      expect(mockCanvas.getContext).toHaveBeenCalledWith("webgl");
      expect(mockCanvas.getContext).toHaveBeenCalledWith("experimental-webgl");
    });

    it("returns false when no WebGL context is available", () => {
      mockCanvas.getContext.mockReturnValue(null);

      const result = detectWebGLSupport();
      expect(result).toBe(false);
    });

    it("returns false when context is not WebGL", () => {
      const mockCanvasContext = { constructor: { name: "CanvasRenderingContext2D" } };
      mockCanvas.getContext.mockReturnValue(mockCanvasContext);

      const result = detectWebGLSupport();
      expect(result).toBe(false);
    });

    it("returns false when an error occurs", () => {
      mockCanvas.getContext.mockImplementation(() => {
        throw new Error("WebGL not supported");
      });

      const result = detectWebGLSupport();
      expect(result).toBe(false);
    });
  });

  describe("getRenderer", () => {
    it("returns svg when useWebGL is explicitly false", () => {
      const result = getRenderer(false);
      expect(result).toBe("svg");
    });

    it("returns webgl when useWebGL is true and WebGL is supported", () => {
      const mockWebGLContext = {
        constructor: { name: "WebGLRenderingContext" },
      };
      mockCanvas.getContext.mockReturnValue(mockWebGLContext);
      Object.setPrototypeOf(mockWebGLContext, WebGLRenderingContext.prototype);

      const result = getRenderer(true);
      expect(result).toBe("webgl");
    });

    it("returns svg when useWebGL is true but WebGL is not supported", () => {
      mockCanvas.getContext.mockReturnValue(null);
      const result = getRenderer(true);
      expect(result).toBe("svg");
    });
  });

  describe("validateDimensions", () => {
    it("returns valid dimensions when provided", () => {
      const result = validateDimensions(800, 600);
      expect(result).toEqual({ width: 800, height: 600 });
    });

    it("returns default dimensions for invalid width", () => {
      const result = validateDimensions(NaN, 600);
      expect(result).toEqual({ width: 400, height: 600 });
    });

    it("returns default dimensions for invalid height", () => {
      const result = validateDimensions(800, -1);
      expect(result).toEqual({ width: 800, height: 300 });
    });

    it("returns default dimensions for zero values", () => {
      const result = validateDimensions(0, 0);
      expect(result).toEqual({ width: 400, height: 300 });
    });

    it("returns default dimensions when no parameters provided", () => {
      const result = validateDimensions();
      expect(result).toEqual({ width: 400, height: 300 });
    });

    it("returns default dimensions for non-numeric values", () => {
      const result = validateDimensions("800" as any, "600" as any);
      expect(result).toEqual({ width: 400, height: 300 });
    });
  });

  describe("getPlotType", () => {
    it("returns base type when using svg renderer", () => {
      expect(getPlotType("scatter", "svg")).toBe("scatter");
      expect(getPlotType("bar", "svg")).toBe("bar");
      expect(getPlotType("line", "svg")).toBe("line");
    });

    it("converts to WebGL types when using webgl renderer", () => {
      expect(getPlotType("scatter", "webgl")).toBe("scattergl");
      expect(getPlotType("line", "webgl")).toBe("scattergl");
    });

    it("keeps non-WebGL types unchanged even with webgl renderer", () => {
      expect(getPlotType("bar", "webgl")).toBe("bar");
      expect(getPlotType("histogram", "webgl")).toBe("histogram");
      expect(getPlotType("contour", "webgl")).toBe("contour");
      expect(getPlotType("heatmap", "webgl")).toBe("heatmap");
    });

    it("passes types without a WebGL twin in the bundle through unchanged", () => {
      expect(getPlotType("scatterpolar", "webgl")).toBe("scatterpolar");
      expect(getPlotType("box", "webgl")).toBe("box");
      expect(getPlotType("pie", "webgl")).toBe("pie");
    });

    it("returns original type for unknown types", () => {
      expect(getPlotType("custom", "webgl")).toBe("custom");
      expect(getPlotType("unknown", "svg")).toBe("unknown");
    });
  });

  describe("createBaseLayout", () => {
    const baseConfig: PlotlyChartConfig = {
      theme: "light",
    };

    it("creates layout with minimal config", () => {
      const layout = createBaseLayout(baseConfig);

      expect(layout).toMatchObject({
        showlegend: true,
        autosize: true,
        plot_bgcolor: "rgba(0,0,0,0)",
        paper_bgcolor: "#ffffff",
        font: {
          family: "var(--font-sans)",
          color: "#000000",
          size: 12,
        },
      });
    });

    it("applies dark theme styling", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        theme: "dark",
      };

      const layout = createBaseLayout(config);

      expect(layout.font?.color).toBe("#ffffff");
      expect(layout.paper_bgcolor).toBe("#0f0f0f");
      expect(layout.xaxis?.gridcolor).toBe("rgba(255,255,255,0.1)");
      expect(layout.yaxis?.gridcolor).toBe("rgba(255,255,255,0.1)");
    });

    it("hides both axes and drops the margins for a sparkline", () => {
      const layout = createBaseLayout({ ...baseConfig, sparkline: true });

      expect(layout.xaxis?.visible).toBe(false);
      expect(layout.yaxis?.visible).toBe(false);
      expect(layout.margin).toMatchObject({ l: 0, r: 0, t: 2, b: 2 });
    });

    it("takes an explicit x tick format so date ticks cannot wrap onto a second line", () => {
      const layout = createBaseLayout({ ...baseConfig, xAxisTickFormat: "%b %-d" });

      expect(layout.xaxis?.tickformat).toBe("%b %-d");
    });

    it("leaves the tick format to plotly when none is given", () => {
      const layout = createBaseLayout(baseConfig);

      expect(layout.xaxis?.tickformat).toBeUndefined();
    });

    it("sets title when provided", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        title: "Test Chart",
      };

      const layout = createBaseLayout(config);

      expect(layout.title).toMatchObject({
        text: "Test Chart",
        font: {
          size: 14,
          family: "var(--font-sans)",
          color: "#000000",
        },
      });
    });

    it("places a chart title below the top legend's reserved band", () => {
      const layout = createBaseLayout({ title: "Chart title", legendPosition: "top" });
      expect(layout.legend).toMatchObject({
        yref: "container",
        y: 1,
        yanchor: "top",
        maxheight: 64,
      });
      expect(layout.title).toMatchObject({
        text: "Chart title",
        yref: "paper",
        y: 1,
        yanchor: "bottom",
      });
      expect(layout.margin?.t).toBeGreaterThan(
        createBaseLayout({ legendPosition: "top" }).margin?.t ?? 0,
      );
    });

    it("configures axis titles", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        xAxisTitle: "X Axis",
        yAxisTitle: "Y Axis",
      };

      const layout = createBaseLayout(config);

      expect(layout.xaxis?.title).toMatchObject({
        text: "X Axis",
        font: {
          size: 14,
          color: "#000000",
          family: "var(--font-sans)",
        },
      });

      expect(layout.yaxis?.title).toMatchObject({
        text: "Y Axis",
        font: {
          size: 14,
          color: "#000000",
          family: "var(--font-sans)",
        },
      });
    });

    it("configures axis types", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        xAxisType: "log",
        yAxisType: "category",
      };

      const layout = createBaseLayout(config);

      expect(layout.xaxis?.type).toBe("log");
      expect(layout.yaxis?.type).toBe("category");
    });

    it("disables legend when specified", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        showLegend: false,
      };

      const layout = createBaseLayout(config);

      expect(layout.showlegend).toBe(false);
    });

    it("anchors the legend outside the right edge by default", () => {
      const layout = createBaseLayout(baseConfig);
      // Outside-right preset: anchor 'left' so the legend hangs OFF the
      // plot's right edge instead of overlapping the data area.
      expect(layout.legend).toMatchObject({
        x: 1.02,
        xref: "paper",
        y: 1,
        xanchor: "left",
        yanchor: "top",
        orientation: "v",
      });
    });

    it("renders a horizontal legend above the plot when legendPosition is 'top'", () => {
      const layout = createBaseLayout({ ...baseConfig, legendPosition: "top" });
      // Container-anchored: y: 1 at the container top, yanchor: 'top'.
      expect(layout.legend).toMatchObject({
        x: 0.5,
        y: 1,
        yref: "container",
        xanchor: "center",
        yanchor: "top",
        orientation: "h",
      });
    });

    it("renders a horizontal legend below the plot when legendPosition is 'bottom'", () => {
      const layout = createBaseLayout({ ...baseConfig, legendPosition: "bottom" });
      // Container-anchored: y: 0 at the container bottom, yanchor: 'bottom'.
      expect(layout.legend).toMatchObject({
        x: 0.5,
        y: 0,
        yref: "container",
        xanchor: "center",
        yanchor: "bottom",
        orientation: "h",
      });
    });

    it("disables grid when specified", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        showGrid: false,
      };

      const layout = createBaseLayout(config);

      expect(layout.xaxis?.showgrid).toBe(false);
      expect(layout.yaxis?.showgrid).toBe(false);
      expect(layout.xaxis?.gridcolor).toBe("rgba(0,0,0,0)");
      expect(layout.yaxis?.gridcolor).toBe("rgba(0,0,0,0)");
    });

    it("applies custom background color", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        backgroundColor: "#f0f0f0",
      };

      const layout = createBaseLayout(config);

      expect(layout.plot_bgcolor).toBe("#f0f0f0");
      expect(layout.paper_bgcolor).toBe("#f0f0f0");
    });

    it("includes annotations with proper styling", () => {
      // jsdom applies no stylesheet, so `readThemeColor` finds nothing and the
      // call sites fall through to their `?? "#literal"` — asserting those would
      // pass even with the token plumbing broken. Stub so the real chain runs.
      const root = document.documentElement;
      root.style.setProperty("--foreground", FOREGROUND_TOKEN);
      root.style.setProperty("--popover", POPOVER_TOKEN);
      onTestFinished(() => {
        root.style.removeProperty("--foreground");
        root.style.removeProperty("--popover");
      });
      const config: PlotlyChartConfig = {
        ...baseConfig,
        annotations: [
          {
            text: "Test annotation",
            x: 1,
            y: 1,
          },
        ],
      };

      const layout = createBaseLayout(config);

      expect(layout.annotations).toHaveLength(1);
      expect(layout.annotations?.[0]).toMatchObject({
        text: "Test annotation",
        x: 1,
        y: 1,
        font: {
          color: FOREGROUND_HEX,
          size: 12,
          family: "var(--font-sans)",
        },
        bgcolor: `${POPOVER_HEX}cc`,
      });
    });

    it("includes shapes", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        shapes: [
          {
            type: "line",
            x0: 0,
            y0: 0,
            x1: 1,
            y1: 1,
          },
        ],
      };

      const layout = createBaseLayout(config);

      expect(layout.shapes).toEqual(config.shapes);
    });

    it("configures interaction modes", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        hoverMode: "x unified",
        dragMode: "pan",
      };

      const layout = createBaseLayout(config);

      expect(layout.hovermode).toBe("x unified");
      expect(layout.dragmode).toBe("pan");
    });

    it("includes fixed dimensions when provided", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        width: 800,
        height: 600,
      };

      const layout = createBaseLayout(config);

      expect(layout.width).toBe(800);
      expect(layout.height).toBe(600);
      expect(layout.autosize).toBe(false);
    });

    it("enables autosize when no dimensions provided", () => {
      const layout = createBaseLayout(baseConfig);

      expect(layout.autosize).toBe(true);
      expect(layout.width).toBeUndefined();
      expect(layout.height).toBeUndefined();
    });

    it("includes animation configuration", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        animation: {
          duration: 750,
          easing: "cubic",
        },
      };

      const layout = createBaseLayout(config);

      expect(layout.transition).toEqual({
        duration: 750,
        easing: "cubic",
      });
    });

    it("shrinks chart-level title and legend fonts in veryCompact tier", () => {
      const config: PlotlyChartConfig = { ...baseConfig, title: "T" };
      const layout = createBaseLayout(config, { veryCompact: true });
      // veryCompact implies compact and snug, so all tier flags trigger.
      expect((layout.title as { font: { size: number } }).font.size).toBe(11);
      expect(layout.legend?.font?.size).toBe(9);
      expect(layout.hoverlabel?.font?.size).toBe(10);
    });

    it("keeps Plotly's trace-name chip by default and drops it on request", () => {
      expect(createBaseLayout(baseConfig).hoverlabel?.namelength).toBeUndefined();
      // 0 empties the name, and Plotly removes the chip rather than drawing an
      // empty one. It is the only hover surface `hoverlabel` cannot colour.
      expect(createBaseLayout({ ...baseConfig, showHoverName: false }).hoverlabel?.namelength).toBe(
        0,
      );
    });

    it("shrinks cell-axis fonts and adds nticks cap under cellCompact", () => {
      const layout = createBaseLayout(baseConfig, { cellCompact: true });
      expect(layout.xaxis?.tickfont?.size).toBe(10);
      expect(layout.yaxis?.tickfont?.size).toBe(10);
      expect(layout.xaxis?.nticks).toBe(8);
      expect(layout.yaxis?.nticks).toBe(8);
      expect(layout.xaxis?.ticklen).toBe(3);
    });

    it("uses ultra-tight margins in veryCompact and grows them per legend side", () => {
      const baseLayout = createBaseLayout(baseConfig, { veryCompact: true });
      expect(baseLayout.margin).toMatchObject({ l: 24, r: 8, t: 16, b: 20 });

      const bottomLegend = createBaseLayout(
        { ...baseConfig, legendPosition: "bottom" },
        { veryCompact: true },
      );
      // Bottom legend reserves at least 64px of bottom margin.
      expect(bottomLegend.margin?.b).toBe(64);
    });

    it("forces legend to bottom under ultraCompact regardless of legendPosition", () => {
      const layout = createBaseLayout(
        { ...baseConfig, legendPosition: "right" },
        { ultraCompact: true },
      );
      expect(layout.legend?.yref).toBe("container");
      expect(layout.legend?.orientation).toBe("h");
      expect(layout.legend?.yanchor).toBe("bottom");
    });

    it("leaves an inside legend in place even under ultraCompact", () => {
      const layout = createBaseLayout(
        { ...baseConfig, legendPosition: "inside-top-right" },
        { ultraCompact: true },
      );
      // Inside legends overlay the plot; no need to force bottom.
      expect(layout.legend?.xanchor).toBe("right");
      expect(layout.legend?.yanchor).toBe("top");
    });

    it("reserves a separate right legend band beside a secondary axis", () => {
      const layout = createBaseLayout(baseConfig, { hasSecondaryAxis: true });
      expect(layout.legend).toMatchObject({ xref: "container", xanchor: "right" });
    });

    it("reserves a separate right legend band beside a colorbar", () => {
      const layout = createBaseLayout(baseConfig, { hasColorbar: true });
      expect(layout.legend).toMatchObject({ x: 0.98, xref: "container", xanchor: "right" });
    });

    it("forces a right legend to bottom under compact + hasColorbar", () => {
      const layout = createBaseLayout(
        { ...baseConfig, legendPosition: "right" },
        { compact: true, hasColorbar: true },
      );
      expect(layout.legend?.orientation).toBe("h");
      expect(layout.legend?.yref).toBe("container");
    });

    it("renders inside-bottom-left legend at the bottom-left corner of the plot", () => {
      const layout = createBaseLayout({ ...baseConfig, legendPosition: "inside-bottom-left" });
      expect(layout.legend).toMatchObject({
        x: 0.02,
        y: 0.02,
        xanchor: "left",
        yanchor: "bottom",
        orientation: "v",
      });
    });
  });

  describe("createSubplotLayout", () => {
    const baseConfig: PlotlyChartConfig = {
      theme: "light",
    };

    it("returns base layout when no subplot config", () => {
      const layout = createSubplotLayout(baseConfig);
      const baseLayout = createBaseLayout(baseConfig);

      expect(layout).toEqual(baseLayout);
    });

    it("merges subplot configuration", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        subplot: {
          rows: 2,
          cols: 2,
        },
      };

      const layout = createSubplotLayout(config);
      const baseLayout = createBaseLayout(config);

      expect(layout).toEqual(baseLayout);
    });
  });

  describe("create3DLayout", () => {
    const baseConfig: PlotlyChartConfig = {
      theme: "light",
      xAxisTitle: "X Axis",
      yAxisTitle: "Y Axis",
      zAxisTitle: "Z Axis",
    };

    it("creates 3D layout with scene configuration", () => {
      const layout = create3DLayout(baseConfig);

      expect(layout.scene).toBeDefined();
      expect(layout.scene?.xaxis?.title?.text).toBe("X Axis");
      expect(layout.scene?.yaxis?.title?.text).toBe("Y Axis");
      expect(layout.scene?.zaxis?.title?.text).toBe("Z Axis");
    });

    it("applies dark theme to 3D scene", () => {
      const config: PlotlyChartConfig = {
        ...baseConfig,
        theme: "dark",
      };

      const layout = create3DLayout(config);

      expect(layout.scene?.xaxis?.color).toBe("#ffffff");
      expect(layout.scene?.yaxis?.color).toBe("#ffffff");
      expect(layout.scene?.zaxis?.color).toBe("#ffffff");
      expect(layout.scene?.xaxis?.gridcolor).toBe("rgba(255,255,255,0.1)");
    });

    it("uses default axis titles when not provided", () => {
      const config: PlotlyChartConfig = {
        theme: "light",
      };

      const layout = create3DLayout(config);

      expect(layout.scene?.xaxis?.title?.text).toBe("X Axis");
      expect(layout.scene?.yaxis?.title?.text).toBe("Y Axis");
      expect(layout.scene?.zaxis?.title?.text).toBe("Z Axis");
    });

    it("includes camera configuration", () => {
      const layout = create3DLayout(baseConfig);

      expect(layout.scene?.camera).toEqual({
        eye: { x: 1.25, y: 1.25, z: 1.25 },
      });
    });
  });

  describe("createPlotlyConfig", () => {
    const baseConfig: PlotlyChartConfig = {
      theme: "light",
    };

    it("creates config with default values", () => {
      const config = createPlotlyConfig(baseConfig);

      expect(config).toMatchObject({
        displayModeBar: true,
        // PlotlyChart observes each container itself; Plotly's own window
        // listener would double every replot.
        responsive: false,
        plotGlPixelRatio: 1,
        staticPlot: false,
        doubleClick: "reset",
        showTips: false,
      });
    });

    it("disables mode bar when specified", () => {
      const chartConfig: PlotlyChartConfig = {
        ...baseConfig,
        showModeBar: false,
      };

      const config = createPlotlyConfig(chartConfig);

      expect(config.displayModeBar).toBe(false);
    });

    it("configures minimal mode bar", () => {
      const chartConfig: PlotlyChartConfig = {
        ...baseConfig,
        modeBarStyle: "minimal",
      };

      const config = createPlotlyConfig(chartConfig);

      expect(config.displayModeBar).toBe(true);
      expect(config.displaylogo).toBe(false);
      expect(config.modeBarButtonsToRemove).toContain("lasso2d");
      expect(config.modeBarButtonsToRemove).toContain("select2d");
    });

    it("configures transparent mode bar", () => {
      const chartConfig: PlotlyChartConfig = {
        ...baseConfig,
        modeBarStyle: "transparent",
      };

      const config = createPlotlyConfig(chartConfig);

      expect(config.displayModeBar).toBe(true);
      expect(config.displaylogo).toBe(false);
      expect(config.modeBarButtonsToRemove).toEqual(["lasso2d", "select2d"]);
    });

    it("configures image export options", () => {
      const chartConfig: PlotlyChartConfig = {
        ...baseConfig,
        downloadFilename: "my-chart",
        imageFormat: "png",
        width: 1000,
        height: 800,
      };

      const config = createPlotlyConfig(chartConfig);

      expect(config.toImageButtonOptions).toMatchObject({
        format: "png",
        filename: "my-chart",
        width: 1000,
        height: 800,
        scale: 1,
      });
    });

    it("validates and corrects dimensions for exports", () => {
      const chartConfig: PlotlyChartConfig = {
        ...baseConfig,
        width: NaN,
        height: -100,
      };

      const config = createPlotlyConfig(chartConfig);

      expect(config.toImageButtonOptions?.width).toBe(400);
      expect(config.toImageButtonOptions?.height).toBe(300);
    });

    it("allows config override", () => {
      const chartConfig: PlotlyChartConfig = {
        ...baseConfig,
        responsive: false,
        staticPlot: true,
      };

      const config = createPlotlyConfig(chartConfig);

      expect(config.responsive).toBe(false);
      expect(config.staticPlot).toBe(true);
    });

    it("switches modebar to hover-only under snug", () => {
      const config = createPlotlyConfig(baseConfig, { snug: true });
      expect(config.displayModeBar).toBe("hover");
      expect(config.displaylogo).toBe(false);
    });

    it("switches modebar to hover-only under compact", () => {
      const config = createPlotlyConfig(baseConfig, { compact: true });
      expect(config.displayModeBar).toBe("hover");
    });

    it("disables the modebar entirely under veryCompact", () => {
      const config = createPlotlyConfig(baseConfig, { veryCompact: true });
      expect(config.displayModeBar).toBe(false);
      expect(config.displaylogo).toBe(false);
    });

    it("keeps modebar off when showModeBar is false even under snug", () => {
      const config = createPlotlyConfig({ ...baseConfig, showModeBar: false }, { snug: true });
      expect(config.displayModeBar).toBe(false);
    });
  });

  describe("detectAxisType", () => {
    it("returns 'linear' for empty input", () => {
      expect(detectAxisType([])).toBe("linear");
    });

    it("treats null/undefined/empty-string as no value", () => {
      expect(detectAxisType([null, undefined, ""])).toBe("linear");
    });

    it("returns 'date' when every value is a Date instance", () => {
      expect(detectAxisType([new Date("2025-01-01"), new Date("2025-02-01")])).toBe("date");
    });

    it("returns 'date' for ISO date strings", () => {
      expect(detectAxisType(["2025-08-26", "2025-08-27"])).toBe("date");
    });

    it("returns 'date' for ISO datetimes with timezone", () => {
      expect(detectAxisType(["2025-08-26T14:30:00.123Z", "2025-08-26T15:00:00+02:00"])).toBe(
        "date",
      );
    });

    it("returns 'category' for non-numeric strings mixed with anything", () => {
      expect(detectAxisType(["alpha", "beta", "gamma"])).toBe("category");
    });

    it("returns 'linear' for numeric strings", () => {
      expect(detectAxisType(["1", "2", "3"])).toBe("linear");
    });

    it("returns 'linear' for plain numbers", () => {
      expect(detectAxisType([1, 2, 3.5])).toBe("linear");
    });

    it("non-numeric string takes precedence over date-like strings", () => {
      expect(detectAxisType(["2025-08-26", "not-a-date"])).toBe("category");
    });

    it("ignores null gaps when classifying", () => {
      expect(detectAxisType([null, "2025-08-26", null, "2025-08-27"])).toBe("date");
    });

    it("returns 'date' for year-month strings (e.g. date_trunc('month'))", () => {
      // Stack mode on area charts only works on numeric/date axes; if
      // these read as 'category' Plotly silently drops the stack call.
      expect(detectAxisType(["2025-01", "2025-02", "2025-03"])).toBe("date");
    });

    it("returns 'date' for year-only strings", () => {
      expect(detectAxisType(["2023", "2024", "2025"])).toBe("date");
    });
  });

  describe("refineAxisType", () => {
    it("preserves an explicit non-linear type without sniffing values", () => {
      expect(refineAxisType({ type: "log" }, [1, 2, 3])).toEqual({ type: "log" });
      expect(refineAxisType({ type: "category" }, ["2025-01-01"])).toEqual({ type: "category" });
      expect(refineAxisType({ type: "date" }, ["alpha"])).toEqual({ type: "date" });
    });

    it("upgrades linear default to 'date' when values look like dates", () => {
      expect(refineAxisType({ type: "linear" }, ["2025-08-26", "2025-08-27"])).toEqual({
        type: "date",
      });
    });

    it("upgrades linear default to 'category' for string values", () => {
      expect(refineAxisType({ type: "linear" }, ["alpha", "beta"])).toEqual({
        type: "category",
        categoryorder: "category ascending",
      });
    });

    it("treats undefined axis as no choice and refines from data", () => {
      expect(refineAxisType(undefined, ["2025-08-26"])).toEqual({ type: "date" });
    });

    it("leaves linear untouched when data is also linear", () => {
      expect(refineAxisType({ type: "linear" }, [1, 2, 3])).toEqual({ type: "linear" });
    });

    it("preserves other axis fields when upgrading the type", () => {
      const axis = { type: "linear" as const, title: { text: "X" }, showgrid: true };
      const refined = refineAxisType(axis, ["2025-08-26"]);
      expect(refined).toMatchObject({
        type: "date",
        title: { text: "X" },
        showgrid: true,
      });
    });
  });

  describe("defaultFacetColumns", () => {
    it("returns 1 for an empty or single-cell grid", () => {
      expect(defaultFacetColumns(0)).toBe(1);
      expect(defaultFacetColumns(1)).toBe(1);
    });

    it("returns ceil(sqrt(n)) for typical n", () => {
      expect(defaultFacetColumns(2)).toBe(2);
      expect(defaultFacetColumns(4)).toBe(2);
      expect(defaultFacetColumns(5)).toBe(3);
      expect(defaultFacetColumns(9)).toBe(3);
      expect(defaultFacetColumns(10)).toBe(4);
    });

    it("caps at the cell count itself", () => {
      expect(defaultFacetColumns(2)).toBeLessThanOrEqual(2);
      expect(defaultFacetColumns(3)).toBe(2);
    });
  });

  describe("extendLayoutForFacets", () => {
    const baseConfig: PlotlyChartConfig = {
      theme: "light",
      xAxisTitle: "X",
      yAxisTitle: "Y",
    };
    const baseLayout = createBaseLayout(baseConfig);

    function getKey(layout: Partial<Plotly.Layout>, key: string): Record<string, unknown> {
      const value = (layout as Record<string, unknown>)[key];
      if (!value || typeof value !== "object") {
        throw new Error(`expected layout key '${key}' to be an object`);
      }
      return value as Record<string, unknown>;
    }

    it("replaces single-axis keys with per-cell xaxisN/yaxisN entries", () => {
      const cells = [
        { title: "A", xaxisId: "x", yaxisId: "y" },
        { title: "B", xaxisId: "x2", yaxisId: "y2" },
      ];
      const out = extendLayoutForFacets(baseLayout, cells, { rows: 1, columns: 2 });
      // Cell 0 keeps the unsuffixed key, cell 1 gets xaxis2/yaxis2.
      expect(out.xaxis).toBeDefined();
      expect(out.yaxis).toBeDefined();
      expect((out as Record<string, unknown>).xaxis2).toBeDefined();
      expect((out as Record<string, unknown>).yaxis2).toBeDefined();
    });

    it("attaches a grid block with the given row/col/roworder", () => {
      const cells = [{ title: "A", xaxisId: "x", yaxisId: "y" }];
      const out = extendLayoutForFacets(baseLayout, cells, {
        rows: 2,
        columns: 3,
        roworder: "bottom to top",
      });
      expect(out.grid).toMatchObject({
        rows: 2,
        columns: 3,
        pattern: "independent",
        roworder: "bottom to top",
      });
    });

    it("matches non-first cells to cell 0 when sharedX/sharedY default to true", () => {
      const cells = [
        { title: "A", xaxisId: "x", yaxisId: "y" },
        { title: "B", xaxisId: "x2", yaxisId: "y2" },
      ];
      const out = extendLayoutForFacets(baseLayout, cells, { rows: 1, columns: 2 });
      expect(getKey(out, "xaxis2").matches).toBe("x");
      expect(getKey(out, "yaxis2").matches).toBe("y");
    });

    it("drops the matches link when sharedX/sharedY are false", () => {
      const cells = [
        { title: "A", xaxisId: "x", yaxisId: "y" },
        { title: "B", xaxisId: "x2", yaxisId: "y2" },
      ];
      const out = extendLayoutForFacets(baseLayout, cells, {
        rows: 1,
        columns: 2,
        sharedX: false,
        sharedY: false,
      });
      const x2 = getKey(out, "xaxis2");
      expect(x2.matches).toBeUndefined();
      expect(x2.showticklabels).toBeUndefined();
    });

    it("only shows X tick labels on the bottom row and Y on the leftmost column", () => {
      // 2x2 grid: cells 0,1 on top, cells 2,3 on bottom.
      const cells = [
        { title: "TL", xaxisId: "x", yaxisId: "y" },
        { title: "TR", xaxisId: "x2", yaxisId: "y2" },
        { title: "BL", xaxisId: "x3", yaxisId: "y3" },
        { title: "BR", xaxisId: "x4", yaxisId: "y4" },
      ];
      const out = extendLayoutForFacets(baseLayout, cells, { rows: 2, columns: 2 });
      // Top row: X ticks hidden.
      expect(getKey(out, "xaxis").showticklabels).toBe(false);
      expect(getKey(out, "xaxis2").showticklabels).toBe(false);
      // Bottom row: X ticks visible.
      expect(getKey(out, "xaxis3").showticklabels).toBe(true);
      expect(getKey(out, "xaxis4").showticklabels).toBe(true);
      // Leftmost column: Y ticks visible.
      expect(getKey(out, "yaxis").showticklabels).toBe(true);
      expect(getKey(out, "yaxis3").showticklabels).toBe(true);
      // Non-leftmost: Y ticks hidden.
      expect(getKey(out, "yaxis2").showticklabels).toBe(false);
      expect(getKey(out, "yaxis4").showticklabels).toBe(false);
    });

    it.each([
      { count: 3, columns: 2, expected: [false, true, true] },
      { count: 5, columns: 3, expected: [false, false, true, true, true] },
    ])(
      "labels the lowest populated cell in each column ($count cells)",
      ({ count, columns, expected }) => {
        const cells = Array.from({ length: count }, (_, i) => ({
          title: `Panel ${i + 1}`,
          xaxisId: i === 0 ? "x" : `x${i + 1}`,
          yaxisId: i === 0 ? "y" : `y${i + 1}`,
        }));
        const out = extendLayoutForFacets(baseLayout, cells, {
          rows: Math.ceil(count / columns),
          columns,
        });
        for (const [i, visible] of expected.entries()) {
          const axis = getKey(out, i === 0 ? "xaxis" : `xaxis${i + 1}`);
          expect(axis.showticklabels).toBe(visible);
          expect(axis.title).toEqual(visible ? baseLayout.xaxis?.title : undefined);
        }
      },
    );

    it("uses the visual bottom row when rows run bottom to top", () => {
      const cells = ["", "2", "3"].map((suffix) => ({
        title: "Panel",
        xaxisId: `x${suffix}`,
        yaxisId: `y${suffix}`,
      }));
      const out = extendLayoutForFacets(baseLayout, cells, {
        rows: 2,
        columns: 2,
        roworder: "bottom to top",
      });
      expect(getKey(out, "xaxis").showticklabels).toBe(true);
      expect(getKey(out, "xaxis2").showticklabels).toBe(true);
      expect(getKey(out, "xaxis3").showticklabels).toBe(false);
      expect(getKey(out, "xaxis").title).toEqual(baseLayout.xaxis?.title);
      expect(getKey(out, "xaxis3").title).toBeUndefined();
    });

    it("preserves independent X tick settings in an incomplete grid", () => {
      const cells = ["", "2", "3"].map((suffix) => ({
        title: "Panel",
        xaxisId: `x${suffix}`,
        yaxisId: `y${suffix}`,
      }));
      const out = extendLayoutForFacets({ ...baseLayout, xaxis: { showticklabels: true } }, cells, {
        rows: 2,
        columns: 2,
        sharedX: false,
      });
      for (const key of ["xaxis", "xaxis2", "xaxis3"]) {
        expect(getKey(out, key).showticklabels).toBe(true);
        expect(getKey(out, key).matches).toBeUndefined();
      }
    });

    it("emits one annotation per cell with non-empty title and honours titleFontSize", () => {
      const cells = [
        { title: "Alpha", xaxisId: "x", yaxisId: "y" },
        { title: "", xaxisId: "x2", yaxisId: "y2" },
        { title: "Gamma", xaxisId: "x3", yaxisId: "y3" },
      ];
      const out = extendLayoutForFacets(baseLayout, cells, {
        rows: 1,
        columns: 3,
        titleFontSize: 10,
      });
      const annotations = (out.annotations ?? []) as Array<Record<string, unknown>>;
      // Empty-title cell is skipped; remaining two annotations.
      const labels = annotations.map((a) => a.text);
      expect(labels).toContain("Alpha");
      expect(labels).toContain("Gamma");
      expect(labels).not.toContain("");
      const alpha = annotations.find((a) => a.text === "Alpha");
      expect((alpha?.font as { size: number }).size).toBe(10);
    });

    it("emits one shared X-title annotation and bumps bottom margin when sharedXTitle", () => {
      const cells = [{ title: "A", xaxisId: "x", yaxisId: "y" }];
      const out = extendLayoutForFacets(baseLayout, cells, {
        rows: 1,
        columns: 1,
        sharedXTitle: true,
      });
      const annotations = (out.annotations ?? []) as Array<Record<string, unknown>>;
      const sharedX = annotations.find((a) => a.text === "X" && a.xref === "paper");
      expect(sharedX).toBeDefined();
      expect(sharedX?.yshift).toBe(-50);
      expect((out.margin as Record<string, number>).b).toBeGreaterThanOrEqual(90);
    });

    it("suppresses per-cell X-title when sharedXTitle is on", () => {
      const cells = [{ title: "A", xaxisId: "x", yaxisId: "y" }];
      const out = extendLayoutForFacets(baseLayout, cells, {
        rows: 1,
        columns: 1,
        sharedXTitle: true,
      });
      expect(getKey(out, "xaxis").title).toBeUndefined();
    });

    it("emits a rotated shared Y-title and bumps left margin when sharedYTitle", () => {
      const cells = [{ title: "A", xaxisId: "x", yaxisId: "y" }];
      const out = extendLayoutForFacets(baseLayout, cells, {
        rows: 1,
        columns: 1,
        sharedYTitle: true,
      });
      const annotations = (out.annotations ?? []) as Array<Record<string, unknown>>;
      const sharedY = annotations.find((a) => a.text === "Y" && a.xref === "paper");
      expect(sharedY).toBeDefined();
      expect(sharedY?.textangle).toBe(-90);
      expect((out.margin as Record<string, number>).l).toBeGreaterThanOrEqual(80);
    });

    it("does not mutate the input layout", () => {
      const cells = [
        { title: "A", xaxisId: "x", yaxisId: "y" },
        { title: "B", xaxisId: "x2", yaxisId: "y2" },
      ];
      const xaxisBefore = baseLayout.xaxis;
      extendLayoutForFacets(baseLayout, cells, { rows: 1, columns: 2 });
      // Input's xaxis untouched.
      expect(baseLayout.xaxis).toBe(xaxisBefore);
    });
  });

  describe("applyReferenceLines", () => {
    // Helpers narrow `Partial<Layout>` fields to plain object arrays for
    // assertion. Plotly's own union types reject our matchObject shape.
    function readShapes(layout: { shapes?: unknown }): Array<Record<string, unknown>> {
      const value = layout.shapes;
      if (value === undefined) return [];
      if (!Array.isArray(value)) throw new Error("expected layout.shapes to be an array");
      return value;
    }
    function readAnnotations(layout: { annotations?: unknown }): Array<Record<string, unknown>> {
      const value = layout.annotations;
      if (value === undefined) return [];
      if (!Array.isArray(value)) throw new Error("expected layout.annotations to be an array");
      return value;
    }
    function nth<T>(arr: T[], i: number): T {
      const v = arr[i];
      if (v === undefined) throw new Error(`expected index ${i} to exist`);
      return v;
    }

    it("is a no-op when referenceLines is undefined or empty", () => {
      const layout: Partial<Layout> = {};
      applyReferenceLines(layout, undefined);
      applyReferenceLines(layout, []);
      expect(layout.shapes).toBeUndefined();
      expect(layout.annotations).toBeUndefined();
    });

    it("emits a vertical line shape anchored to xaxis with y domain", () => {
      const layout: Partial<Layout> = {};
      const lines: ReferenceLineSpec[] = [{ axis: "x", value: 5 }];
      applyReferenceLines(layout, lines);
      const shapes = readShapes(layout);
      expect(shapes).toHaveLength(1);
      expect(nth(shapes, 0)).toMatchObject({
        type: "line",
        xref: "x",
        yref: "y domain",
        x0: 5,
        x1: 5,
        y0: 0,
        y1: 1,
        layer: "below",
      });
    });

    it("emits a horizontal line shape anchored to yaxis with x domain", () => {
      const layout: Partial<Layout> = {};
      applyReferenceLines(layout, [{ axis: "y", value: 7 }]);
      expect(nth(readShapes(layout), 0)).toMatchObject({
        type: "line",
        xref: "x domain",
        yref: "y",
        x0: 0,
        x1: 1,
        y0: 7,
        y1: 7,
      });
    });

    it("applies user color/dash/width and falls back to defaults", () => {
      const layout: Partial<Layout> = {};
      applyReferenceLines(layout, [
        { axis: "x", value: 1, color: "#ff0000", dash: "dot", width: 3 },
        { axis: "x", value: 2 },
      ]);
      const shapes = readShapes(layout);
      expect(nth(shapes, 0).line).toEqual({ color: "#ff0000", width: 3, dash: "dot" });
      // Defaults: #9ca3af / dash / 1.5.
      expect(nth(shapes, 1).line).toEqual({ color: "#9ca3af", width: 1.5, dash: "dash" });
    });

    it("anchors a vertical line and its label at the same UTC instant", () => {
      const layout: Partial<Layout> = {};
      const value = "2025-11-27T09:00:00.123Z";
      applyReferenceLines(layout, [
        { axis: "x", value, label: "Start" },
        { axis: "x", value: "invalidZ" },
        { axis: "x", value: "1000" },
      ]);
      expect(readShapes(layout)).toMatchObject([{ x0: value, x1: value }]);
      expect(readAnnotations(layout)).toMatchObject([{ x: value, text: "Start" }]);
    });

    it("skips lines with non-finite value", () => {
      const layout: Partial<Layout> = {};
      applyReferenceLines(layout, [
        { axis: "x", value: Number.NaN },
        { axis: "y", value: Number.POSITIVE_INFINITY },
        { axis: "x", value: 2 },
      ]);
      expect(readShapes(layout)).toHaveLength(1);
    });

    it("repeats each line across every cell when cells is provided", () => {
      const layout: Partial<Layout> = {};
      const cells = [
        { xaxisId: "x", yaxisId: "y" },
        { xaxisId: "x2", yaxisId: "y2" },
        { xaxisId: "x3", yaxisId: "y3" },
      ];
      applyReferenceLines(layout, [{ axis: "x", value: 1 }], { cells });
      const shapes = readShapes(layout);
      expect(shapes).toHaveLength(3);
      expect(shapes.map((s) => s.xref)).toEqual(["x", "x2", "x3"]);
    });

    it("emits a label annotation only on the first cell", () => {
      const layout: Partial<Layout> = {};
      const cells = [
        { xaxisId: "x", yaxisId: "y" },
        { xaxisId: "x2", yaxisId: "y2" },
      ];
      applyReferenceLines(layout, [{ axis: "x", value: 1, label: "Threshold" }], { cells });
      const annotations = readAnnotations(layout);
      expect(annotations).toHaveLength(1);
      expect(nth(annotations, 0)).toMatchObject({
        text: "Threshold",
        xref: "x",
        yref: "y domain",
      });
    });

    it("y-axis labels anchor at the right edge of the first cell", () => {
      const layout: Partial<Layout> = {};
      applyReferenceLines(layout, [{ axis: "y", value: 3, label: "target" }]);
      expect(nth(readAnnotations(layout), 0)).toMatchObject({
        text: "target",
        xref: "x domain",
        yref: "y",
        xanchor: "right",
        yanchor: "bottom",
      });
    });

    it("appends to existing shapes/annotations rather than replacing them", () => {
      const existingShape = { type: "rect" as const };
      const existingAnnotation = { text: "existing" };
      const layout: Partial<Layout> = {
        shapes: [existingShape],
        annotations: [existingAnnotation],
      };
      applyReferenceLines(layout, [{ axis: "x", value: 1, label: "new" }]);
      expect(readShapes(layout)).toHaveLength(2);
      expect(readAnnotations(layout)).toHaveLength(2);
      expect(nth(readShapes(layout), 0)).toBe(existingShape);
      expect(nth(readAnnotations(layout), 0)).toBe(existingAnnotation);
    });
  });
});
