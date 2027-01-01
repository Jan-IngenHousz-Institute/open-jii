import type { Page } from "@playwright/test";

import { firstAmbitReading as start, openAmbitChart } from "../ambit-over-time-fixtures.ts";
import { expect, test } from "../fixtures.ts";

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
  test.describe(timezoneId, { tag: "@store" }, () => {
    test.skip(!process.env.E2E_STORE_URL, "Requires the disposable Ambit QA store");
    test.use({ timezoneId });
    for (const chartType of ["line", "scatter"] as const) {
      test(`${chartType} shows UTC dates on a list-only chart`, async ({ page }) => {
        await openAmbitChart(page, chartType);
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
      await openAmbitChart(page, "scatter", { reference: true });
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
        await openAmbitChart(page, chartType, {
          second: "phi2",
          useWebGL: chartType === "line" && gl,
        });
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

test.describe("Ambit reading windows", { tag: "@store" }, () => {
  test.skip(!process.env.E2E_STORE_URL, "Requires the disposable Ambit QA store");

  test("keeps visible elapsed readings when zooming a logarithmic X with no column", async ({
    page,
  }) => {
    await openAmbitChart(page, "line", { noX: true, relativeLog: true });
    const plot = page.locator(".js-plotly-plot").first();
    const line = plot.locator(".js-line").first();
    await expect(line).toBeVisible({ timeout: 30_000 });
    await plot.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect
      .poll(() =>
        plot.evaluate((element) => {
          const chart = element as HTMLElement & {
            _fullLayout: { xaxis: { type: string; autorange: boolean; range: number[] } };
            data: { x: number[] }[];
          };
          const { type, autorange, range } = chart._fullLayout.xaxis;
          const xs = chart.data[0].x;
          // Wait for the zoomed redraw to drop the last steady sample at 37.4 seconds.
          const visible = xs.filter((x) => x >= 10 ** range[0] && x <= 10 ** range[1]);
          return {
            type,
            autorange,
            redrawn: !xs.includes(37_400),
            visible: new Set(visible).size > 1,
          };
        }),
      )
      .toEqual({ type: "log", autorange: false, redrawn: true, visible: true });
    await expect(line).toBeVisible();
  });

  // The final steady measurement starts at 23:59 and has 45 readings spaced 850 ms apart.
  const lastParent = Date.parse("2025-11-29T23:59:00Z");
  const lastReading = lastParent + 44 * 850;
  for (const [second, total, from, last] of [
    ["phi2", "237,816", "28 Nov 2025 16:53", lastParent],
    ["ref_trace", "466,560", "29 Nov 2025 09:00", lastReading],
  ] as const) {
    test(`trace and ${second} both reach the end of day three past the read limit`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await openAmbitChart(page, "line", { second, threeDays: true });
      const plot = page.locator(".js-plotly-plot").first();
      await expect(plot).toBeVisible({ timeout: 60_000 });
      const ends = await plot.evaluate((element) => {
        const { data } = element as HTMLElement & { data: { x: string[] }[] };
        return data.map(({ x }) => Date.parse(x.at(-1) ?? ""));
      });
      expect(ends).toEqual([lastReading, last]);
      await expect(
        page.getByText(
          `Showing the newest 100,000 of ${total} rows, from ${from} to 29 Nov 2025 23:59 UTC.`,
        ),
      ).toBeVisible();
    });
  }

  const missingTimestamp =
    "The other series have no timestamp on X, so they do not line up with the readings. Choose a timestamp column for X.";

  test("explains how to align yield with the readings when X is empty", async ({ page }) => {
    await openAmbitChart(page, "line", { second: "phi2", noX: true });
    await expect(page.getByText(missingTimestamp).first()).toBeVisible({ timeout: 30_000 });
  });

  test("keeps every yield and the newest readings past the limit when X is empty", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await openAmbitChart(page, "line", { second: "phi2", noX: true, threeDays: true });
    await expect(
      page.getByText(
        "Showing 100,000 of 237,816 rows. Rows without a timestamp or Unix-millisecond X are kept first. Times shown range from 28 Nov 2025 17:34 to 29 Nov 2025 23:59 UTC.",
      ),
    ).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(missingTimestamp).first()).toBeVisible();
    await page.getByRole("button", { name: "Show every point", exact: true }).click();

    // QA01 records one yield per minute and another at each of 72 daily flashes.
    const parents = 3 * (1440 + 72);
    const plot = page.locator(".js-plotly-plot").first();
    await expect
      .poll(
        () =>
          plot.evaluate((element) => {
            const { data } = element as HTMLElement & { data?: { x: number[]; y: number[] }[] };
            if (data?.length !== 2) return null;
            const [trace, yieldSeries] = data;
            return {
              yields: yieldSeries.y.length,
              readings: trace.x.length,
              first: trace.x[0],
              last: trace.x.at(-1),
            };
          }),
        { timeout: 30_000 },
      )
      .toEqual({
        yields: parents,
        readings: 100_000 - parents,
        first: Date.parse("2025-11-28T17:34:22.100Z"),
        last: lastReading,
      });
  });
});
