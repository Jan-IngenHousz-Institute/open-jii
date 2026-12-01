import { chromium, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { build } from "vite";

// Run with: pnpm --filter @repo/e2e exec node scripts/check-sloped-reference-lines.mjs
const fixture = fileURLToPath(
  new URL("../../../packages/ui/src/components/charts/sloped-line-fixture.tsx", import.meta.url),
);
const bundle = await build({
  configFile: false,
  root: fileURLToPath(new URL("../../../packages/ui", import.meta.url)),
  define: { global: "globalThis", "process.env.NODE_ENV": JSON.stringify("production") },
  esbuild: { jsx: "automatic" },
  logLevel: "error",
  plugins: [
    {
      name: "sloped-line-fixture",
      resolveId: (id) => (id === fixture ? fixture : null),
      load(id) {
        if (id !== fixture) return;
        return `
        import { createRoot } from "react-dom/client";
        import { CartesianChart } from "./cartesian-chart";
        createRoot(document.getElementById("chart")).render(
          <CartesianChart
            data={[{ traceType: "scatter", x: [1, 2, 3], y: [1, 2, 3] }]}
            config={{
              width: 900,
              height: 480,
              dragMode: "zoom",
              referenceLines: [{ axis: "sloped", slope: 1, intercept: 0, label: "Target" }],
            }}
          />,
        );
      `;
      },
    },
  ],
  build: {
    write: false,
    minify: false,
    lib: { entry: fixture, formats: ["iife"], name: "SlopedLineFixture", fileName: "fixture" },
  },
});
const script = bundle[0].output.find((file) => file.type === "chunk");
if (!script) throw new Error("Missing chart fixture bundle");

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  page.on("pageerror", (error) => console.error(error));
  await page.setContent('<div id="chart" style="width: 900px; height: 480px"></div>');
  await page.addScriptTag({ content: script.code });

  const overlay = page.locator(".shapelayer .shape-group path");
  const label = page.getByText("Target", { exact: true });
  await expect(overlay).toBeVisible();
  await expect(label).toBeVisible();

  const graph = page.locator(".js-plotly-plot");
  const originalRanges = await graph.evaluate((plot) => {
    plot.rangeEvents = [];
    plot.on("plotly_relayouting", (update) => plot.rangeEvents.push(["preview", update]));
    plot.on("plotly_relayout", (update) => plot.rangeEvents.push(["applied", update]));
    return [plot._fullLayout.xaxis.range, plot._fullLayout.yaxis.range];
  });
  const dragArea = await page.locator(".nsewdrag").boundingBox();
  if (!dragArea) throw new Error("Missing chart drag area");
  const startX = dragArea.x + dragArea.width * 0.4;
  const startY = dragArea.y + dragArea.height * 0.3;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 2, startY + 1);
  await expect(overlay).toBeVisible();
  await expect(label).toBeVisible();
  await page.mouse.up();

  await expect(overlay).toBeVisible();
  await expect(label).toBeVisible();
  expect(await graph.evaluate((plot) => plot.rangeEvents)).toEqual([["preview", {}]]);
  expect(
    await graph.evaluate((plot) => [plot._fullLayout.xaxis.range, plot._fullLayout.yaxis.range]),
  ).toEqual(originalRanges);

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 150, startY + 100);
  await expect(overlay).toBeHidden();
  await expect(label).toBeHidden();
  await page.mouse.move(startX + 2, startY + 1);
  await expect(overlay).toBeVisible();
  await expect(label).toBeVisible();
  await page.mouse.up();
  await expect(overlay).toBeVisible();
  await expect(label).toBeVisible();
  expect(
    await graph.evaluate((plot) => [plot._fullLayout.xaxis.range, plot._fullLayout.yaxis.range]),
  ).toEqual(originalRanges);
  console.log("Sloped overlays stay visible for tiny box zooms and reappear when a box shrinks.");
} finally {
  await browser.close();
}
