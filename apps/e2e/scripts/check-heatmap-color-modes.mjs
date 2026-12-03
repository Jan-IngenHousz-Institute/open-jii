import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { detectAxisType } from "../../../packages/ui/src/components/charts/utils.ts";
import { transformHeatmapData } from "../../web/components/experiment-visualizations/charts/scientific/heatmap/transform.ts";

// Run with: pnpm --filter @repo/e2e exec tsx scripts/check-heatmap-color-modes.mjs
const requireUi = createRequire(new URL("../../../packages/ui/package.json", import.meta.url));
const sources = ["x", "y", "z"].map((role) => ({ columnName: role, role, tableName: "t" }));
const browser = await chromium.launch();

try {
  const page = await browser.newPage();
  await page.setContent('<div id="chart"></div>');
  await page.addScriptTag({ path: requireUi.resolve("plotly.js/dist/plotly-cartesian.min.js") });

  async function render(rows, config = {}) {
    const result = transformHeatmapData(rows, sources, {
      heatmapColorMode: "presence",
      heatmapShowColorbar: false,
      ...config,
    });
    assert.equal(result.degenerateReason, null);
    const [series] = result.series;
    const xType = detectAxisType(series.x);
    const yType = detectAxisType(series.y);
    return page.evaluate(
      async ({ trace, xType, yType }) => {
        const chart = document.getElementById("chart");
        await window.Plotly.newPlot(chart, [trace], {
          width: 720,
          height: 350,
          margin: { l: 50, r: 30, t: 30, b: 40 },
          xaxis: { type: xType },
          yaxis: { type: yType },
        });
        const element = chart.querySelector(".heatmaplayer image");
        const href = element.getAttributeNS("http://www.w3.org/1999/xlink", "href");
        if (!href?.startsWith("data:image/png;")) {
          throw new Error(`Plotly returned no heatmap PNG (${element.outerHTML.slice(0, 200)})`);
        }
        const image = new Image();
        image.src = href;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        return {
          width: canvas.width,
          height: canvas.height,
          alpha: Array.from(data.filter((_, index) => index % 4 === 3)),
          firstPixel: Array.from(data.subarray(0, 4)),
        };
      },
      { trace: { ...series, type: "heatmap" }, xType, yType },
    );
  }

  const gap = await render(
    ["10:00", "10:15", "10:30"].map((time, index) => ({
      x: `2026-03-01T${time}:00Z`,
      y: "sensor",
      z: [1, null, 2][index],
    })),
  );
  assert.equal(gap.width, 3);
  assert.equal(gap.height, 1);
  assert.deepEqual(gap.alpha, [255, 0, 255]);

  const image = await page.locator(".heatmaplayer image").boundingBox();
  assert.ok(image);
  const hoverLabel = page.locator(".hoverlayer .hovertext");
  const hoverCell = (index) =>
    page.mouse.move(image.x + (image.width * (index + 0.5)) / 3, image.y + image.height / 2);
  await hoverCell(0);
  await hoverLabel.filter({ hasText: "z: 1" }).waitFor();
  await hoverCell(1);
  await hoverLabel.waitFor({ state: "hidden" });
  await hoverCell(2);
  await hoverLabel.filter({ hasText: "z: 2" }).waitFor();

  const emptyAxes = await render([
    { x: 1, y: 1, z: 1 },
    { x: 2, y: 1, z: null },
    { x: 1, y: 2, z: null },
    { x: 2, y: 2, z: null },
    { x: 3, y: 3, z: 2 },
  ]);
  assert.equal(emptyAxes.width, 3);
  assert.equal(emptyAxes.height, 3);
  assert.deepEqual(emptyAxes.alpha, [0, 0, 255, 0, 0, 0, 255, 0, 0]);

  const sparse = await render(Array.from({ length: 11 }, (_, i) => ({ x: i, y: i, z: i })));
  assert.equal(sparse.alpha.filter((alpha) => alpha === 255).length, 11);
  assert.equal(sparse.alpha.filter((alpha) => alpha === 0).length, 110);

  // The plot is 640 pixels wide, so each of these cells gets one pixel.
  const pixelCells = await render(Array.from({ length: 640 }, (_, x) => ({ x, y: 1, z: 1 })));
  assert.equal(pixelCells.width, 640);
  assert.ok(pixelCells.alpha.every((alpha) => alpha === 255));

  const atAxisLimit = await render(Array.from({ length: 8_192 }, (_, x) => ({ x, y: 1, z: 1 })));
  assert.equal(atAxisLimit.width, 8_192);
  assert.ok(atAxisLimit.alpha.every((alpha) => alpha === 255));

  const flatRows = [1, 2].flatMap((x) => [1, 2].map((y) => ({ x, y, z: 5 })));
  const thresholdConfig = {
    heatmapColorMode: "threshold",
    heatmapThresholds: [3],
    heatmapColorscale: "Greys",
  };
  for (const rows of [
    flatRows,
    flatRows.filter(({ x }) => x === 1),
    flatRows.filter(({ y }) => y === 1),
  ]) {
    const threshold = await render(rows, thresholdConfig);
    assert.deepEqual(
      threshold.alpha,
      rows.map(() => 255),
    );
    assert.deepEqual(threshold.firstPixel, [255, 255, 255, 255]);
  }

  console.log("Presence and Threshold bands heatmaps render as expected.");
} finally {
  await browser.close();
}
