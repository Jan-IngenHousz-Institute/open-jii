import { zExperimentDataResponse } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { expect, test } from "../fixtures.ts";
import {
  openPrivateTimedChart,
  PRIVATE_TIMED_TABLE,
  privateTimedReadings,
  seedPrivateTimedReadings,
} from "../private-timed-list-fixtures.ts";
import { plottedSeries } from "../timed-list-fixtures.ts";

test.use({ screenshot: "off", video: "off", trace: "off" });

test.describe("authorized private timed readings", () => {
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
    await openPrivateTimedChart(page, "line", index + 1);
    await expect
      .poll(async () => (await plottedSeries(page)).map((series) => series.x.length))
      .toEqual([longest, 1]);
    const series = await plottedSeries(page);
    expect(
      series[0].x.every(
        (time, point) =>
          time === readings[index][point].t && series[0].y[point] === readings[index][point].v,
      ),
    ).toBe(true);
    await page.reload();
    await expect
      .poll(async () => (await plottedSeries(page)).map((series) => series.x.length))
      .toEqual([longest, 1]);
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
      const expected = readings.flat().sort((a, b) => a.t - b.t);
      const { experiment } = await openPrivateTimedChart(page, type);
      const response = await page.request.post(
        `${process.env.E2E_API_URL ?? "http://localhost:3020"}/api/v1/experiments/${experiment.id}/data/query`,
        {
          data: {
            tableName: PRIVATE_TIMED_TABLE,
            columns: "trace",
            timedLists: { columns: ["trace"], includeRows: false },
            limit: 100_000,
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
      if (type === "line") {
        expect(reducedCount).toBeLessThan(expected.length);
        await page.getByRole("button", { name: "Show every point", exact: true }).click();
      }
      await expect
        .poll(async () => (await plottedSeries(page))[0]?.x.length ?? Infinity)
        .toBe(expected.length);
      const drawn = await plottedSeries(page);
      expect(
        drawn[0].x.every(
          (value, index) => value === expected[index].t && drawn[0].y[index] === expected[index].v,
        ),
      ).toBe(true);
      expect(drawn[1].x.length).toBe(200);
      expect(
        drawn[1].x.every(
          (value, index) =>
            value === readings[index][0].t && drawn[1].y[index] === readings[index][0].v,
        ),
      ).toBe(true);

      const drag = page.locator(".js-plotly-plot .nsewdrag").first();
      const box = await drag.boundingBox();
      if (!box) throw new Error("Missing plot zoom target");
      await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.9, { steps: 10 });
      await page.mouse.up();
      await expect
        .poll(async () =>
          page
            .locator(".js-plotly-plot")
            .first()
            .evaluate((element) => {
              const plot = element as HTMLElement & { layout: { xaxis: { autorange: boolean } } };
              return plot.layout.xaxis.autorange;
            }),
        )
        .toBe(false);
      if (type === "line") {
        await page.getByRole("button", { name: "Draw at screen resolution", exact: true }).click();
        await expect
          .poll(async () => (await plottedSeries(page))[0]?.x.length ?? Infinity)
          .toBeLessThan(expected.length);
      }
      await page.reload();
      await expect
        .poll(async () => (await plottedSeries(page))[0]?.x.length)
        .toBe(type === "line" ? reducedCount : expected.length);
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
