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
  "figure-fonts",
  "figure-legend",
  "figure-renderer",
  "png-export",
  "png-resolution",
];
const logo = "openJII_logo_RGB_horizontal_green_yellow_trimmed.svg";
const logoPath = new URL(`../../web/public/${logo}`, import.meta.url);
const browser = await chromium.launch();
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
    const name = path.slice("/charts/".length);
    const source = modules.includes(name)
      ? await readFile(new URL(`${name}.ts`, chartModules), "utf8")
      : {
          "/charts/plotly-runtime": "export const Plotly = window.Plotly;",
          "/hooks/use-toast": 'export function toast() { throw new Error("Unexpected toast"); }',
        }[path];
    if (!source) return route.abort();
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    });
    return route.fulfill({ contentType: "text/javascript", body: outputText });
  });
  await page.goto("http://figure.test/");
  await page.addScriptTag({ path: requireUi.resolve("plotly.js/dist/plotly.min.js") });

  for (const position of ["top", "bottom", "right", "inside"]) {
    const result = await page.evaluate(async (position) => {
      const { renderChartFigure } = await import("/charts/figure-renderer");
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
} finally {
  await browser.close();
}
