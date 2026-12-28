import type { Page } from "@playwright/test";

import {
  DATA_QUERY_MAX_LIMIT,
  zExperimentDataResponse,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { expect, test } from "../fixtures.ts";
import {
  openPrivateTimedChart,
  PRIVATE_TIMED_TABLE,
  privateTimedReadings,
  readingsByTime,
  seedPrivateTimedReadings,
} from "../private-timed-list-fixtures.ts";
import { plottedSeries } from "../timed-list-fixtures.ts";

test.use({ screenshot: "off", video: "off", trace: "off" });

async function showEveryPoint(page: Page) {
  await expect.poll(async () => (await plottedSeries(page)).length).toBe(2);
  const button = page.getByRole("button", { name: "Show every point", exact: true });
  if (!(await button.isVisible())) return false;
  await button.click();
  return true;
}

test.describe("authorized private timed readings", { tag: "@store" }, () => {
  test.skip(
    !process.env.E2E_PRIVATE_TIMED_READINGS || !process.env.E2E_STORE_URL,
    "Requires an authorized private sample and a disposable local store",
  );
  test.beforeAll(async () => {
    await seedPrivateTimedReadings();
  });

  test("a parent filter draws one complete longest burst", async ({ page }) => {
    const readings = await privateTimedReadings();
    const longest = Math.max(...readings.map((trace) => trace.length));
    const index = readings.findIndex((trace) => trace.length === longest);
    const expectedBurst = readingsByTime(readings[index]);
    await openPrivateTimedChart(page, "line", index + 1);
    async function checkBurst() {
      await showEveryPoint(page);
      await expect
        .poll(async () => (await plottedSeries(page)).map((series) => series.x.length))
        .toEqual([longest, 1]);
      const [burst] = await plottedSeries(page);
      expect(
        burst.x.every(
          (time, point) =>
            time === expectedBurst[point].t && burst.y[point] === expectedBurst[point].v,
        ),
      ).toBe(true);
    }
    await checkBurst();
    await page.reload();
    await checkBurst();
    console.log(
      JSON.stringify({
        singleBurstPoints: longest,
        scalarPoints: 1,
        exactPairsPreserved: true,
        parentFilterAndReload: true,
      }),
    );
  });

  for (const type of ["line", "scatter"] as const) {
    test(`${type} preserves every real time/value pair through rendering and reload`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      const readings = await privateTimedReadings();
      const expected = readingsByTime(readings.flat());
      const baselines = readingsByTime(readings.map((trace) => trace[0]));
      const { experiment } = await openPrivateTimedChart(page, type);
      const response = await page.request.post(
        `${process.env.E2E_API_URL ?? "http://localhost:3020"}/api/v1/experiments/${experiment.id}/data/query`,
        {
          data: {
            tableName: PRIVATE_TIMED_TABLE,
            columns: "trace",
            timedLists: { columns: ["trace"], includeRows: false },
            limit: DATA_QUERY_MAX_LIMIT,
          },
        },
      );
      expect(response.ok()).toBe(true);
      const data = zExperimentDataResponse.parse(await response.json())[0].data;
      expect(data?.totalRows).toBe(expected.length);
      expect(data?.truncated).toBe(false);
      // Only booleans and counts enter failure reports, never a private reading.
      expect(
        data?.rows.every(
          (row, index) =>
            Number(row.__openjii_reading_time) === expected[index].t &&
            Number(row.__openjii_reading_value) === expected[index].v,
        ),
      ).toBe(true);

      const initial = await plottedSeries(page);
      const reducedCount = initial[0].x.length;
      const wasReduced = type === "line" && (await showEveryPoint(page));
      await expect
        .poll(async () => (await plottedSeries(page))[0]?.x.length ?? Infinity)
        .toBe(expected.length);
      const drawn = await plottedSeries(page);
      expect(
        drawn[0].x.every(
          (value, index) => value === expected[index].t && drawn[0].y[index] === expected[index].v,
        ),
      ).toBe(true);
      expect(drawn[1].x.length).toBe(baselines.length);
      expect(
        drawn[1].x.every(
          (value, index) =>
            value === baselines[index].t && drawn[1].y[index] === baselines[index].v,
        ),
      ).toBe(true);

      const plot = page.locator(".js-plotly-plot").first();
      await expect
        .poll(async () => {
          await page.getByRole("button", { name: "Zoom in", exact: true }).click();
          return plot.evaluate((element) => {
            const chart = element as HTMLElement & { layout?: { xaxis: { autorange: boolean } } };
            return chart.layout?.xaxis.autorange;
          });
        })
        .toBe(false);
      if (wasReduced) {
        const reset = page.getByRole("button", { name: "Draw at screen resolution", exact: true });
        await reset.click();
        await expect(reset).toBeHidden();
        // A chart can drop markers while retaining every point.
        if (reducedCount < expected.length) {
          await expect
            .poll(async () => (await plottedSeries(page))[0]?.x.length ?? Infinity)
            .toBeLessThan(expected.length);
        }
      }
      await page.reload();
      await expect.poll(async () => (await plottedSeries(page))[0]?.x.length).toBe(reducedCount);
      console.log(
        JSON.stringify({
          type,
          measurements: readings.length,
          sourcePoints: expected.length,
          initialDrawnPoints: reducedCount,
          scalarPoints: drawn[1].x.length,
          exactPairsPreserved: true,
          zoomAndReload: true,
        }),
      );
    });
  }
});
