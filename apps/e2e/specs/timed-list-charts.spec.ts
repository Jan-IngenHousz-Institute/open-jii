import {
  DATA_QUERY_MAX_LIMIT,
  zExperimentDataResponse,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { zExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { expect, test } from "../fixtures.ts";
import {
  CAP_TABLE,
  openTimedListDashboard,
  openTimedListChart,
  plottedSeries,
} from "../timed-list-fixtures.ts";

test.describe("timed list chart readings", { tag: "@store" }, () => {
  test.skip(
    !process.env.E2E_STORE_URL,
    "Requires the disposable timed-list QA store and seeded fixture",
  );
  for (const type of ["line", "scatter"] as const) {
    test(`${type} keeps embedded times, ordinary rows and matched reference values`, async ({
      page,
    }) => {
      await openTimedListChart(page, type);
      await expect
        .poll(async () => (await plottedSeries(page)).map((series) => series.x.length))
        .toEqual([18, 6, 6, 12]);
      const series = await plottedSeries(page);
      expect(series[0].x.slice(0, 6)).toEqual([9, 9, 10, 10, 11, 11]);
      expect(series[1].x).toEqual([10, 10, 20, 20, 30, 30]);
      expect(series[2].y).toEqual([34, 38, 34, 38, 34, 38]);
      expect(series[3].x.slice(0, 4)).toEqual([10.5, 10.5, 11.5, 11.5]);
      const picker = page.getByRole("combobox", { name: "Column", exact: true }).nth(1);
      await picker.click();
      await expect(page.getByRole("option", { name: /^plain\b/ })).toHaveCount(0);
      await page.getByRole("option", { name: /^baseline\b/ }).click();
      await expect.poll(async () => (await plottedSeries(page))[0].x.length).toBe(6);
      await picker.click();
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === "PATCH" && response.url().includes("/visualizations/"),
      );
      await page.getByRole("option", { name: /^burst\b/ }).click();
      expect((await saved).ok()).toBe(true);
      await expect.poll(async () => (await plottedSeries(page))[0].x.length).toBe(18);
      await page.reload();
      await expect.poll(async () => (await plottedSeries(page))[0].x.length).toBe(18);
    });
  }

  test("adding a timestamp X to a saved burst preserves its numeric times after reload", async ({
    page,
  }) => {
    await openTimedListChart(page, "line", { timedOnly: true });
    const picker = page.getByRole("combobox", { name: "Column", exact: true }).first();
    await picker.click();
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" && response.url().includes("/visualizations/"),
    );
    await page.getByRole("option", { name: /^timestamp\b/ }).click();
    const chart = zExperimentVisualization.parse(await (await saved).json());
    expect(chart.dataConfig.dataSources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "y", columnName: "burst", timedList: true }),
        expect.objectContaining({ role: "x", columnName: "timestamp" }),
      ]),
    );
    await page.reload();
    await expect(picker).toContainText("timestamp");
    await expect
      .poll(async () => (await plottedSeries(page))[0]?.x.slice(0, 6))
      .toEqual([9, 9, 10, 10, 11, 11]);
    const axisType = await page
      .locator(".js-plotly-plot")
      .first()
      .evaluate(
        (element) =>
          (element as HTMLElement & { layout: { xaxis: { type: string } } }).layout.xaxis.type,
      );
    expect(axisType).toBe("linear");
  });

  test("chart filters select parent rows before independent expansion", async ({ page }) => {
    await openTimedListChart(page, "line", { filtered: true });
    await expect
      .poll(async () => (await plottedSeries(page)).map((series) => series.x.length))
      .toEqual([9, 3, 3, 6]);
    expect((await plottedSeries(page))[0].y).toEqual([11, 12, 13, 15, 16, 17, 19, 20, 21]);
    await page.reload();
    await expect.poll(async () => (await plottedSeries(page))[0].x.length).toBe(9);
  });

  test("dashboard filters re-expand only matching parent rows", async ({ page }) => {
    await openTimedListDashboard(page);
    await expect
      .poll(async () => (await plottedSeries(page)).map((series) => series.x.length))
      .toEqual([9, 3, 3, 6]);
    expect((await plottedSeries(page))[0].y).toEqual([11, 12, 13, 15, 16, 17, 19, 20, 21]);
    await page.getByRole("combobox").filter({ hasText: "A" }).click();
    await page.getByRole("option", { name: "B", exact: true }).click();
    await expect.poll(async () => (await plottedSeries(page))[0].y[0]).toBe(18);
    await expect
      .poll(async () => (await plottedSeries(page)).map((series) => series.x.length))
      .toEqual([9, 3, 3, 6]);
    expect((await plottedSeries(page))[2].y).toEqual([38, 38, 38]);
  });

  test("ordinary charts still save without a list setting", async ({ page }) => {
    await openTimedListChart(page, "line", { legacy: true });
    await expect
      .poll(async () => (await plottedSeries(page)).map((series) => series.x.length))
      .toEqual([6, 6]);
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" && response.url().includes("/visualizations/"),
    );
    await page
      .getByRole("textbox", { name: "Series name", exact: true })
      .first()
      .fill("Baseline QA");
    const response = await saved;
    expect(response.ok()).toBe(true);
    expect(
      zExperimentVisualization
        .parse(await response.json())
        .dataConfig.dataSources.every(
          (source: Record<string, unknown>) => !("timedList" in source),
        ),
    ).toBe(true);
    await page.reload();
    await expect.poll(async () => (await plottedSeries(page))[0].name).toBe("Baseline QA");
  });

  test("one burst beyond the point cap shows the expanded truncation notice", async ({ page }) => {
    test.setTimeout(90_000);
    const { experiment } = await openTimedListChart(page, "line", { cap: true });
    const response = await page.request.post(
      `${process.env.E2E_API_URL ?? "http://localhost:3020"}/api/v1/experiments/${experiment.id}/data/query`,
      {
        data: {
          tableName: CAP_TABLE,
          columns: "burst",
          timedLists: { columns: ["burst"], includeRows: false },
          limit: 4,
        },
      },
    );
    expect(response.ok()).toBe(true);
    const data = zExperimentDataResponse.parse(await response.json())[0].data;
    if (!data) throw new Error("Missing capped data response");
    expect(data.rows.map((row) => Number(row.__openjii_reading_time))).toEqual([
      99_997, 99_998, 99_999, 100_000,
    ]);
    expect(data.totalRows).toBe(DATA_QUERY_MAX_LIMIT + 1);
    expect(data.truncated).toBe(true);
    await expect(
      page.getByText(/100,000 of 100,001 rows with the highest times, from 1 to 100,000/),
    ).toBeVisible();
    const pointCount = () =>
      page
        .locator(".js-plotly-plot")
        .first()
        .evaluate((element) => {
          const { data } = element as HTMLElement & { data?: { x: number[] }[] };
          return data?.[0]?.x.length ?? Infinity;
        });
    await expect.poll(pointCount).toBeLessThan(DATA_QUERY_MAX_LIMIT);
    await page.getByRole("button", { name: "Show every point", exact: true }).click();
    await expect.poll(pointCount, { timeout: 30_000 }).toBe(DATA_QUERY_MAX_LIMIT);
  });
});
