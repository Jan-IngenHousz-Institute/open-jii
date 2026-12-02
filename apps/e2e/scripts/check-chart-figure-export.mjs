import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import ts from "typescript";

// Run with pnpm --filter @repo/e2e exec node scripts/check-chart-figure-export.mjs.
const chartModules = new URL("../../../packages/ui/src/components/charts/", import.meta.url);
const requireUi = createRequire(new URL("../../../packages/ui/package.json", import.meta.url));
const modules = [
  "download-chart-image",
  "figure-caption",
  "figure-export",
  "figure-fonts",
  "figure-legend",
  "figure-renderer",
  "png-export",
  "png-resolution",
];
const logo = "openJII_logo_RGB_horizontal_green_yellow_trimmed.svg";
const logoPath = new URL(`../../web/public/${logo}`, import.meta.url);
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage();
  await page.route("http://figure.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") {
      return route.fulfill({ contentType: "text/html", body: '<div id="chart"></div>' });
    }
    if (path === `/${logo}`) {
      return route.fulfill({ contentType: "image/svg+xml", body: await readFile(logoPath) });
    }

    // Load the app's export modules as browser JS. The adapter exposes the same installed Plotly.
    const modulePath = path.replace(/\.tsx?$/, "");
    const name = modulePath.slice("/charts/".length);
    const source = modules.includes(name)
      ? await readFile(new URL(`${name}.ts`, chartModules), "utf8")
      : {
          "/charts/plotly-runtime": "export const Plotly = window.Plotly;",
          "/hooks/use-toast": 'export function toast() { throw new Error("Unexpected toast"); }',
        }[modulePath];
    if (!source) return route.abort();
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    });
    return route.fulfill({ contentType: "text/javascript", body: outputText });
  });
  await page.goto("http://figure.test/");
  await page.addScriptTag({ path: requireUi.resolve("plotly.js/dist/plotly.min.js") });
  console.log(
    "Chromium " +
      browser.version() +
      ", Plotly " +
      (await page.evaluate(() => window.Plotly.version)),
  );

  for (const position of ["top", "bottom", "right", "inside"]) {
    const result = await page.evaluate(async (position) => {
      const { renderChartFigure } = await import("/charts/figure-renderer.ts");
      const chart = document.getElementById("chart");
      const Plotly = window.Plotly;
      document.documentElement.style.setProperty("--chart-font", "Arial");
      document.documentElement.style.setProperty("--font-sans", "var(--chart-font), system-ui");
      const legend = {
        top: { orientation: "h", yref: "container", y: 1, yanchor: "top" },
        bottom: { orientation: "h", yref: "container", y: 0, yanchor: "bottom" },
        right: { orientation: "v", x: 1, xref: "container", xanchor: "right", yanchor: "top" },
        inside: { orientation: "v", x: 0.9, xanchor: "right", y: 0.9, yanchor: "top" },
      }[position];
      await Plotly.newPlot(
        chart,
        Array.from({ length: 18 }, (_, i) => ({
          type: "scatter",
          mode: "lines",
          name: `Treatment group ${i + 1}`,
          x: [1, 2],
          y: [1, i + 2],
          line: { color: i === 17 ? "#ff0000" : "#000000", width: 3 },
        })),
        {
          width: 480,
          height: 420,
          font: { family: "var(--font-sans)" },
          plot_bgcolor: "#f7f7f7",
          showlegend: true,
          legend: {
            xref: "container",
            x: 0.5,
            xanchor: "center",
            ...legend,
            maxheight: 64,
            font: { family: "var(--other-font, var(--chart-font))" },
          },
          margin: { t: 92, b: 92, l: 56, r: 160, autoexpand: false },
          xaxis: { title: { text: "Time" } },
          yaxis: { title: { text: "Yield" } },
        },
      );
      chart.querySelector(".legend").dispatchEvent(new WheelEvent("wheel", { deltaY: 400 }));
      const scroll = chart.querySelector(".legend .scrollbox").getAttribute("transform");
      const plotSize = (node) => {
        const clip = node.querySelector(".plotclip rect");
        return [clip.getAttribute("width"), clip.getAttribute("height")];
      };
      const livePlotSize = plotSize(chart);
      const svgBlob = await renderChartFigure(chart, { format: "svg" });
      const svg = new DOMParser().parseFromString(
        await svgBlob.text(),
        "image/svg+xml",
      ).documentElement;
      document.body.append(svg);
      const viewport = svg.getBoundingClientRect();
      const axisFont = svg.querySelector(".xtick text").style.fontFamily;
      const legendFont = svg.querySelector(".legendtext").style.fontFamily;
      const rects = [...svg.querySelectorAll(".legend .legendtext")].map((node) =>
        node.getBoundingClientRect(),
      );
      const withinViewport = rects.every(
        (rect) =>
          rect.x >= viewport.x &&
          rect.y >= viewport.y &&
          rect.right <= viewport.right &&
          rect.bottom <= viewport.bottom,
      );
      const plotBounds = svg.querySelector(".bglayer .bg").getBoundingClientRect();
      const legendBounds = svg.querySelector(".legend .bg").getBoundingClientRect();
      const outsidePlot = {
        top: legendBounds.bottom <= plotBounds.y,
        bottom: legendBounds.y >= plotBounds.bottom,
        right: legendBounds.x >= plotBounds.right,
        inside: legendBounds.y >= plotBounds.bottom,
      }[position];
      const lastSymbol = svg
        .querySelectorAll(".legend .legendlines path")[17]
        .getBoundingClientRect();
      const scale = 300 / 96;
      const png = await renderChartFigure(chart, { format: "png", dpi: 300 });
      const pixels = await createImageBitmap(png);
      const canvas = document.createElement("canvas");
      canvas.width = pixels.width;
      canvas.height = pixels.height;
      const context = canvas.getContext("2d");
      context.drawImage(pixels, 0, 0);
      const { data } = context.getImageData(
        Math.floor((lastSymbol.x - viewport.x) * scale),
        Math.floor((lastSymbol.y - viewport.y - 2) * scale),
        Math.floor(lastSymbol.width * scale),
        Math.ceil(4 * scale),
      );
      const lastSymbolInPng = data.some(
        (red, i) => i % 4 === 0 && red > 230 && data[i + 1] < 30 && data[i + 2] < 30,
      );
      const output = {
        scroll,
        scrollAfterExport: chart.querySelector(".legend .scrollbox").getAttribute("transform"),
        clip: svg.querySelector(".legend .scrollbox").getAttribute("clip-path"),
        axisFont,
        legendFont,
        entryCount: rects.length,
        withinViewport,
        livePlotSize,
        svgPlotSize: plotSize(svg),
        svgHeight: viewport.height,
        pngWidth: pixels.width,
        expectedPngWidth: Math.floor(viewport.width * scale),
        lastSymbolInPng,
        outsidePlot,
      };
      pixels.close();
      svg.remove();
      Plotly.purge(chart);
      return output;
    }, position);
    assert.match(
      result.scroll,
      /translate\(0,-[\d.]+\)/,
      `${position}: the live legend must have scrolled`,
    );
    assert.equal(result.scrollAfterExport, result.scroll, position);
    assert.equal(result.clip, null, `${position}: SVG labels must not clip to the live viewport`);
    assert.equal(result.axisFont, "Arial, system-ui, sans-serif", position);
    assert.equal(result.legendFont, "Arial, sans-serif", position);
    assert.equal(result.entryCount, 18, position);
    assert.ok(result.withinViewport, `${position}: all SVG labels must fit within the figure`);
    assert.ok(result.outsidePlot, `${position}: the SVG legend must fit outside the plot`);
    assert.deepEqual(result.svgPlotSize, result.livePlotSize, position);
    assert.ok(result.svgHeight > 420, `${position}: the figure needs room for the legend`);
    assert.equal(result.pngWidth, result.expectedPngWidth, position);
    assert.ok(result.lastSymbolInPng, `${position}: the last legend symbol must appear in PNG`);
  }
  console.log(
    "Scrolled top, bottom, right and inside legends fit in PNG and SVG with resolved fonts.",
  );

  const regression = await page.evaluate(async () => {
    const { renderChartFigure } = await import("/charts/figure-renderer.ts");
    const { PngFigureAllocationError, PngFigureTooLargeError } = await import(
      "/charts/figure-export.ts"
    );
    const chart = document.getElementById("chart");
    const Plotly = window.Plotly;
    const parseSvg = (markup) => new DOMParser().parseFromString(markup, "image/svg+xml");
    const svgSize = (svg) => ["width", "height"].map((key) => Number(svg.getAttribute(key)));
    const pngSize = (bytes) => [bytes.getUint32(16), bytes.getUint32(20)];
    async function pngInfo(blob) {
      const buffer = await blob.arrayBuffer();
      const bytes = new DataView(buffer);
      for (let offset = 8; offset < buffer.byteLength; offset += bytes.getUint32(offset) + 12) {
        const type = String.fromCharCode(...new Uint8Array(buffer, offset + 4, 4));
        if (type === "pHYs") {
          return {
            size: pngSize(bytes),
            bytes: blob.size,
            density: [bytes.getUint32(offset + 8), bytes.getUint32(offset + 12)],
            unit: bytes.getUint8(offset + 16),
          };
        }
      }
      throw new Error("Missing PNG density");
    }

    function glBitmapSize(svg) {
      const dataUrl = [...svg.querySelectorAll("image")]
        .map((image) => image.getAttributeNS("http://www.w3.org/1999/xlink", "href"))
        .find((href) => href?.startsWith("data:image/png;base64,"));
      if (!dataUrl) throw new Error("Missing embedded WebGL bitmap");
      const bytes = Uint8Array.from(atob(dataUrl.split(",")[1].slice(0, 32)), (char) =>
        char.charCodeAt(0),
      );
      return pngSize(new DataView(bytes.buffer));
    }

    const pngSources = [];
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = function (blob) {
      if (blob.type === "image/svg+xml") pngSources.push(blob);
      return createObjectURL.call(this, blob);
    };

    let dataUrlCalls = 0;
    let webglContexts = 0;
    const toDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      dataUrlCalls++;
      return toDataURL.apply(this, args);
    };
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type.includes("webgl")) webglContexts++;
      return getContext.call(this, type, ...args);
    };

    async function withUserAgent(userAgent, run, maxTouchPoints = 0) {
      Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
      Object.defineProperty(navigator, "maxTouchPoints", {
        value: maxTouchPoints,
        configurable: true,
      });
      try {
        return await run();
      } finally {
        delete navigator.userAgent;
        delete navigator.maxTouchPoints;
      }
    }

    const positions = Array.from({ length: 5_001 }, (_, index) => index / 5_000);
    const glTrace = { type: "scattergl", mode: "markers", x: positions, y: positions };
    const points = { type: "scatter", mode: "markers", x: [1, 2], y: [3, 4] };
    const gl = [];
    for (const scrolling of [false, true]) {
      const traces = scrolling
        ? [glTrace, ...Array.from({ length: 12 }, (_, i) => ({ ...points, name: "Group " + i }))]
        : [glTrace];
      await Plotly.newPlot(
        chart,
        traces,
        {
          width: 640,
          height: 400,
          showlegend: true,
          legend: { x: 0.9, y: 0.9, xanchor: "right", yanchor: "top", maxheight: 64 },
          margin: { t: 60, b: 60, l: 50, r: 120, autoexpand: false },
        },
        { plotGlPixelRatio: 1 },
      );
      const pngs = [];
      for (const dpi of [150, 300, 600]) {
        pngSources.length = 0;
        const png = await renderChartFigure(chart, { format: "png", dpi });
        if (pngSources.length !== 1) throw new Error("Expected one SVG rasterization per PNG");
        const svg = parseSvg(await pngSources[0].text()).documentElement;
        pngs.push({
          ...(await pngInfo(png)),
          sourceSize: svgSize(svg),
          bitmapSize: glBitmapSize(svg),
        });
      }
      const svg = parseSvg(
        await (await renderChartFigure(chart, { format: "svg" })).text(),
      ).documentElement;
      gl.push({
        liveRatio: chart._context.plotGlPixelRatio,
        pngs,
        svg: { size: svgSize(svg), bitmapSize: glBitmapSize(svg) },
      });
      Plotly.purge(chart);
    }

    await Plotly.newPlot(
      chart,
      Array.from({ length: 560 }, (_, i) => ({
        ...points,
        name: "Group " + (i + 1),
      })),
      {
        width: 420,
        height: 260,
        showlegend: true,
        legend: { x: 0.9, y: 0.9, xanchor: "right", maxheight: 64 },
      },
    );
    const legendOptions = { caption: { name: "Long legend", url: "http://figure.test/chart" } };
    const tall = await pngInfo(
      await renderChartFigure(chart, { format: "png", dpi: 300, ...legendOptions }),
    );
    async function rejectPng(dpi, options = {}) {
      pngSources.length = 0;
      const startDataUrls = dataUrlCalls;
      const startWebglContexts = webglContexts;
      try {
        await renderChartFigure(chart, { format: "png", dpi, ...options });
      } catch (error) {
        if (!(error instanceof PngFigureTooLargeError)) throw error;
        return {
          message: error.message,
          lowerDpi: error.lowerDpi,
          rasterizations: pngSources.length,
          dataUrlCalls: dataUrlCalls - startDataUrls,
          webglContexts: webglContexts - startWebglContexts,
        };
      }
      throw new Error("Oversized PNG unexpectedly rendered");
    }
    const tallRejection = await rejectPng(600, legendOptions);
    const firefox148Rejection = await withUserAgent("Mozilla/5.0 Firefox/148.0", () =>
      rejectPng(300, legendOptions),
    );
    Plotly.purge(chart);

    await Plotly.newPlot(
      chart,
      [
        glTrace,
        ...Array.from({ length: 560 }, (_, i) => ({ ...points, name: "Group " + (i + 1) })),
      ],
      {
        width: 640,
        height: 400,
        showlegend: true,
        legend: { x: 0.9, y: 0.9, xanchor: "right", yanchor: "top", maxheight: 64 },
      },
      { plotGlPixelRatio: 1 },
    );
    const glTallRejection = await rejectPng(600, legendOptions);
    const beforeGlExport = dataUrlCalls;
    const glTall = await pngInfo(
      await renderChartFigure(chart, { format: "png", dpi: 300, ...legendOptions }),
    );
    const glTallExportDataUrls = dataUrlCalls - beforeGlExport;
    Plotly.purge(chart);

    await Plotly.newPlot(chart, [points], { width: 11_100, height: 260 });
    const wideRejection = await rejectPng(600);
    Plotly.purge(chart);

    // The caption crosses the iOS WebKit area limit. Desktop browsers can encode the same PNG.
    await Plotly.newPlot(chart, [points], { width: 1_300, height: 1_200 });
    const captionedPng = (dpi) =>
      renderChartFigure(chart, { format: "png", dpi, ...legendOptions });
    const captioned = await pngInfo(await captionedPng(600));
    const safariUserAgent =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15";
    const desktopSafari = await withUserAgent(safariUserAgent, async () =>
      pngInfo(await captionedPng(600)),
    );
    const ipadAreaRejection = await withUserAgent(
      safariUserAgent,
      () => rejectPng(600, legendOptions),
      5,
    );
    const iosAreaRejection = await withUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/151.0.0.0 Mobile/15E148 Safari/604.1",
      () => rejectPng(600, legendOptions),
    );
    const unknownAreaRejection = await withUserAgent("Mozilla/5.0", () =>
      rejectPng(600, legendOptions),
    );

    async function rejectPngAtRuntime(dpi) {
      pngSources.length = 0;
      try {
        await captionedPng(dpi);
      } catch (error) {
        if (!(error instanceof PngFigureAllocationError)) throw error;
        return {
          message: error.message,
          cause: error.cause?.name,
          rasterizations: pngSources.length,
        };
      }
      throw new Error("PNG unexpectedly rendered after a canvas refusal");
    }

    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      if (this.canvas.width === 8125) {
        throw new DOMException("Canvas exceeds max size.", "InvalidStateError");
      }
      return drawImage.apply(this, args);
    };
    let drawRefusal;
    try {
      drawRefusal = await rejectPngAtRuntime(600);
    } finally {
      CanvasRenderingContext2D.prototype.drawImage = drawImage;
    }

    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      if (this.width === 4062) return queueMicrotask(() => callback(null));
      return toBlob.call(this, callback, ...args);
    };
    let encodeRefusal;
    try {
      encodeRefusal = await rejectPngAtRuntime(300);
    } finally {
      HTMLCanvasElement.prototype.toBlob = toBlob;
    }
    Plotly.purge(chart);

    await Plotly.newPlot(chart, [points], { width: 1_500, height: 900 });
    const notice = "Showing 2 of 12,000 rows";
    const notes = { truncationNotice: notice };
    const svg = parseSvg(
      await (await renderChartFigure(chart, { format: "svg", ...notes })).text(),
    ).documentElement;
    const caption = [...svg.querySelectorAll(":scope > text > tspan")].map(
      (row) => row.textContent,
    );
    const drawnText = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      drawnText.push(text);
      return fillText.call(this, text, ...args);
    };
    const large = await pngInfo(
      await renderChartFigure(chart, { format: "png", dpi: 600, ...notes }),
    );
    Plotly.purge(chart);
    return {
      gl,
      tall,
      tallRejection,
      wideRejection,
      firefox148Rejection,
      glTallRejection,
      glTall,
      glTallExportDataUrls,
      captioned,
      desktopSafari,
      ipadAreaRejection,
      iosAreaRejection,
      unknownAreaRejection,
      drawRefusal,
      encodeRefusal,
      large,
      truncatedSvg: { size: svgSize(svg), caption },
      drawnText,
    };
  });

  for (const [index, figure] of regression.gl.entries()) {
    assert.equal(figure.svg.size[1] > 400, index === 1);
    assert.equal(figure.liveRatio, 1);
    assert.deepEqual(figure.svg.bitmapSize, [2560, 1600]);
    for (const [i, png] of figure.pngs.entries()) {
      const dpi = [150, 300, 600][i];
      const scale = dpi / 96;
      const glScale = Math.min(4, scale);
      assert.deepEqual(png.bitmapSize, [640 * glScale, 400 * glScale].map(Math.floor));
      assert.deepEqual(png.density, Array(2).fill(Math.round(dpi / 0.0254)));
      assert.equal(png.unit, 1);
      assert.deepEqual(png.sourceSize, figure.svg.size);
      assert.equal(png.size[0], Math.floor(png.sourceSize[0] * scale));
      assert.ok(png.size[1] > Math.floor(png.sourceSize[1] * scale));
    }
  }
  assert.deepEqual(regression.tall.density, [11811, 11811]);
  assert.equal(regression.tall.size[0], 1312);
  assert.ok(regression.tall.size[1] > 30_000);
  for (const [rejection, lowerDpi] of [
    [regression.tallRejection, 300],
    [regression.wideRejection, 300],
    [regression.firefox148Rejection, 150],
    [regression.glTallRejection, 300],
    [regression.ipadAreaRejection, 300],
    [regression.iosAreaRejection, 300],
    [regression.unknownAreaRejection, 300],
  ]) {
    assert.equal(rejection.lowerDpi, lowerDpi);
    assert.ok(rejection.message.includes("Use " + lowerDpi + " dpi or SVG"));
    assert.equal(rejection.rasterizations, 0);
    assert.equal(rejection.dataUrlCalls, 0);
    assert.equal(rejection.webglContexts, 0);
  }
  assert.equal(regression.glTall.size[0], 2000);
  assert.deepEqual(regression.glTall.density, [11811, 11811]);
  assert.ok(regression.glTallExportDataUrls > 0);
  assert.deepEqual(regression.captioned.size, [8125, 8421]);
  assert.deepEqual(regression.captioned.density, [23622, 23622]);
  assert.deepEqual(regression.desktopSafari.size, regression.captioned.size);
  assert.deepEqual(regression.desktopSafari.density, regression.captioned.density);
  for (const refusal of [regression.drawRefusal, regression.encodeRefusal]) {
    assert.match(refusal.message, /at this size\. Try a lower resolution or SVG/);
    assert.equal(refusal.rasterizations, 1);
  }
  assert.equal(regression.drawRefusal.cause, "InvalidStateError");
  assert.equal(regression.large.size[0], 9375);
  assert.deepEqual(regression.large.density, [23622, 23622]);
  assert.deepEqual(regression.truncatedSvg, {
    size: [1500, 932],
    caption: ["Showing 2 of 12,000 rows"],
  });
  assert.deepEqual(regression.drawnText, ["Showing 2 of 12,000 rows"]);
  console.log(JSON.stringify(regression, null, 2));
} finally {
  await browser.close();
}
