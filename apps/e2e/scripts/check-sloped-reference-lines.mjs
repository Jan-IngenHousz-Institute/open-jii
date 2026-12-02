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
        import { CartesianChart } from "./cartesian-chart.tsx";
        createRoot(document.getElementById("chart")).render(
          <CartesianChart
            data={[{ traceType: "scatter", x: [1, 2, 3], y: [1, 2, 3] }]}
            config={{
              width: 900,
              height: 480,
              dragMode: window.fixtureDragMode,
              scrollZoom: true,
              referenceLines: [{ axis: "sloped", slope: 1, intercept: 0, label: "Target" }],
            }}
            uirevision="chart"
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
async function openChart({ dragMode = "zoom", hasTouch = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, hasTouch });
  page.on("pageerror", (error) => console.error(error));
  await page.setContent('<div id="chart" style="width: 900px; height: 480px"></div>');
  await page.evaluate((mode) => {
    window.fixtureDragMode = mode;
  }, dragMode);
  await page.addScriptTag({ content: script.code });

  const overlay = page.locator(".shapelayer .shape-group path");
  const label = page.getByText("Target", { exact: true });
  await expect(overlay).toBeVisible();
  await expect(label).toBeVisible();

  const dragArea = await page.locator(".nsewdrag").boundingBox();
  if (!dragArea) throw new Error("Missing chart drag area");
  return {
    page,
    overlay,
    label,
    graph: page.locator(".js-plotly-plot"),
    startX: Math.round(dragArea.x + dragArea.width * 0.4),
    startY: Math.round(dragArea.y + dragArea.height * 0.3),
  };
}

async function observeFrames(graph, startEvent) {
  await graph.evaluate((plot, eventName) => {
    const events = [];
    const frames = [];
    plot.on("plotly_relayouting", () => events.push("preview"));
    plot.on("plotly_relayout", () => events.push("relayout"));

    plot.frameCheck = { events, frames, trusted: false };
    plot.addEventListener(
      eventName,
      (event) => {
        events.push(eventName);
        plot.frameCheck.trusted = event.isTrusted;
        function sample() {
          const path = plot.querySelector(".shapelayer .shape-group path");
          const point = plot.querySelector(".scatterlayer .point");
          if (!path || !point) throw new Error("Missing line or data point");
          const origin = new DOMPoint(0, 0).matrixTransform(point.getScreenCTM());
          const a = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
          const b = path
            .getPointAtLength(path.getTotalLength())
            .matrixTransform(path.getScreenCTM());
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distance =
            Math.abs(dx * (origin.y - a.y) - dy * (origin.x - a.x)) / Math.hypot(dx, dy);
          frames.push({
            pathVisible: getComputedStyle(path).visibility === "visible",
            labelVisible:
              getComputedStyle(plot.querySelector(".annotation")).visibility === "visible",
            distance,
          });
          if (frames.length < 24) requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      },
      { capture: true, once: true },
    );
  }, startEvent);
}

async function readFrames(graph) {
  await expect.poll(() => graph.evaluate((plot) => plot.frameCheck.frames.length)).toBe(24);
  return graph.evaluate((plot) => plot.frameCheck);
}

function expectAlignedOverlay(frames) {
  let misalignedFrames = 0;
  for (const { pathVisible, labelVisible, distance } of frames) {
    misalignedFrames = (pathVisible || labelVisible) && distance > 0.1 ? misalignedFrames + 1 : 0;
    expect(
      misalignedFrames,
      `Visible overlay was ${distance.toFixed(2)} px off its marker`,
    ).toBeLessThanOrEqual(1);
  }
}

async function checkBoxZoom() {
  const { page, graph, overlay, label, startX, startY } = await openChart();
  const originalRanges = await graph.evaluate((plot) => {
    plot.rangeEvents = [];
    plot.on("plotly_relayouting", (update) => plot.rangeEvents.push(["preview", update]));
    plot.on("plotly_relayout", (update) => plot.rangeEvents.push(["applied", update]));
    return [plot._fullLayout.xaxis.range, plot._fullLayout.yaxis.range];
  });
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
}

async function checkCanceledTouchPan() {
  const { page, graph, overlay, label, startX, startY } = await openChart({
    dragMode: "pan",
    hasTouch: true,
  });
  const session = await page.context().newCDPSession(page);
  await observeFrames(graph, "pointercancel");
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: startX, y: startY }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: startX + 150, y: startY }],
  });
  await expect(overlay).toBeHidden();
  await expect(label).toBeHidden();
  await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });

  const { events, frames, trusted } = await readFrames(graph);
  expect(trusted).toBe(true);
  expect(events).toEqual(["preview", "pointercancel"]);
  expect(frames[0].distance).toBeGreaterThan(1);
  expectAlignedOverlay(frames);
  expect(frames.every(({ pathVisible, labelVisible }) => !pathVisible && !labelVisible)).toBe(true);
  await page.getByRole("button", { name: "Reset axes" }).tap();
  await expect(overlay).toBeVisible();
  await expect(label).toBeVisible();
  console.log("Canceled touch pan keeps sloped overlays hidden until the axes are reset.");
}

async function checkWheelThenClick() {
  const { page, graph, overlay, label, startX, startY } = await openChart();
  await observeFrames(graph, "click");
  await page.mouse.move(startX, startY);
  await page.mouse.wheel(0, -120);
  await page.mouse.click(startX, startY);

  const { events, frames } = await readFrames(graph);
  expect(events).toEqual(["preview", "click", "relayout"]);
  expectAlignedOverlay(frames);
  await expect(overlay).toBeVisible();
  await expect(label).toBeVisible();
  expect(frames.at(-1).distance).toBeLessThan(0.1);
  console.log("Wheel zoom followed by a click restores the aligned sloped line and label.");
}

try {
  await checkBoxZoom();
  await checkCanceledTouchPan();
  await checkWheelThenClick();
} finally {
  await browser.close();
}
