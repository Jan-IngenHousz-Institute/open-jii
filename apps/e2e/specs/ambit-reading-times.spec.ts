import type { Page } from "@playwright/test";

import {
  zExperimentVisualization,
  zExperimentVisualizationList,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { CreateExperimentVisualizationBody } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { expect, test } from "../fixtures.ts";
import { findSeedExperiment, locale } from "../helpers.ts";

const start = "2025-11-27T09:00:00.000Z";
const timestamp = "measurement_time_utc";

async function openChart(
  page: Page,
  chartType: "line" | "scatter",
  mixed: boolean,
  { useWebGL = false, reference = false } = {},
) {
  const experiment = await findSeedExperiment();
  const api = process.env.E2E_API_URL ?? "http://localhost:3020";
  const endpoint = `${api}/api/v1/experiments/${experiment.id}/visualizations`;
  const name = `Ambit UTC ${chartType} ${mixed ? "with yield" : "trace"}${useWebGL ? " GL" : ""}${reference ? " reference" : ""}`;
  const tableName = "ambit_trace_qa";
  const body: CreateExperimentVisualizationBody = {
    name,
    chartType,
    chartFamily: "basic",
    config: {
      xAxisType: "date",
      mode: chartType === "line" ? "lines" : "markers",
      useWebGL,
      referenceLines: reference
        ? [{ axis: "x", value: Date.parse(start), label: "Start" }]
        : undefined,
    },
    dataConfig: {
      tableName,
      dataSources: [
        { role: "x", tableName, columnName: timestamp },
        { role: "y", tableName, columnName: "trace", timedList: true },
      ],
      filters: [
        { column: timestamp, operator: "between", value: [start, "2025-11-27T14:59:59Z"] },
        { column: "device_output", operator: "equals", value: "QA01" },
      ],
    },
  };
  if (mixed) body.dataConfig.dataSources.push({ role: "y", tableName, columnName: "phi2" });
  const listed = await page.request.get(endpoint);
  expect(listed.ok()).toBe(true);
  const existing = zExperimentVisualizationList
    .parse(await listed.json())
    .find((chart) => chart.name === name);
  const saved = existing
    ? await page.request.patch(`${endpoint}/${existing.id}`, { data: body })
    : await page.request.post(endpoint, { data: body });
  expect(saved.ok(), await saved.text()).toBe(true);
  const chart = zExperimentVisualization.parse(await saved.json());
  await page.goto(
    `/${locale}/platform/experiments/${experiment.id}/analysis/visualizations/${chart.id}`,
  );
}

async function positions(page: Page) {
  return page
    .locator(".js-plotly-plot")
    .first()
    .evaluate((element) => {
      const plot = element as HTMLElement & {
        _fullLayout: { xaxis: { type: string; c2p: (x: number) => number } };
        _fullData: { type: string; x: string[] }[];
        calcdata: { x: number; t: { x: number[] } }[][];
      };
      const axis = plot._fullLayout.xaxis;
      const points = plot._fullData.map(({ type, x }, i) => {
        const first = plot.calcdata[i][0];
        const ms = type === "scattergl" ? first.t.x[0] : first.x;
        return { type, raw: x[0], ms, pixel: axis.c2p(ms) };
      });
      return { axis: axis.type, points };
    });
}

// Seed with scripts/seed-ambit-over-time-qa.ts on the disposable timed-list store.
for (const timezoneId of ["UTC", "Europe/Amsterdam", "Australia/Darwin"]) {
  test.describe(timezoneId, () => {
    test.skip(!process.env.E2E_STORE_URL, "Requires the disposable Ambit QA store");
    test.use({ timezoneId });
    for (const chartType of ["line", "scatter"] as const) {
      test(`${chartType} shows UTC dates on a list-only chart`, async ({ page }) => {
        await openChart(page, chartType, false);
        await expect(page.locator(".xtick").filter({ hasText: "2025" }).first()).toBeVisible({
          timeout: 30_000,
        });
        const { axis, points } = await positions(page);
        expect(axis).toBe("date");
        expect(points[0]).toMatchObject({ raw: start, ms: Date.parse(start) });
      });
    }
    test("places an X reference line on the first reading of a list-only chart", async ({
      page,
    }) => {
      await openChart(page, "scatter", false, { reference: true });
      const plot = page.locator(".js-plotly-plot").first();
      const line = plot.locator(".shapelayer path").first();
      await line.waitFor({ state: "attached", timeout: 30_000 });
      const { axis, points } = await positions(page);
      expect(axis).toBe("date");
      expect(points[0].ms).toBe(Date.parse(start));
      const linePixel = await line.evaluate((path) => {
        const area = path.closest(".js-plotly-plot")?.querySelector(".nsewdrag");
        if (!area) throw new Error("Missing Plotly plot area");
        return path.getBoundingClientRect().left - area.getBoundingClientRect().left;
      });
      expect(linePixel).toBeCloseTo(points[0].pixel, 1);
    });
    for (const [chartType, gl] of [
      ["line", false],
      ["line", true],
      ["scatter", true],
    ] as const) {
      test(`${chartType} aligns the first reading and yield in ${gl ? "WebGL" : "SVG"}`, async ({
        page,
      }) => {
        await openChart(page, chartType, true, { useWebGL: chartType === "line" && gl });
        await expect
          .poll(async () => (await positions(page)).points.length, { timeout: 30_000 })
          .toBe(2);
        const {
          axis,
          points: [trace, yieldPoint],
        } = await positions(page);
        expect(axis).toBe("date");
        expect(trace).toMatchObject({ type: gl ? "scattergl" : "scatter", ms: Date.parse(start) });
        expect(trace.ms - yieldPoint.ms).toBe(0);
        expect(trace.pixel - yieldPoint.pixel).toBe(0);
      });
    }
  });
}
