import { useLocale } from "@/hooks/useLocale";
import { render, screen } from "@/test/test-utils";
import { useContext, useEffect } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { afterEach, expect, it, vi } from "vitest";

import * as translations from "@repo/i18n";
import german from "@repo/i18n/locales/de-DE/experimentVisualizations.json";
import english from "@repo/i18n/locales/en-US/experimentVisualizations.json";
import dutch from "@repo/i18n/locales/nl-NL/experimentVisualizations.json";
import {
  ChartFigureRegistration,
  useChartFigureRegistration,
} from "@repo/ui/components/charts/figure-export-context";

import { ChartWithReadNotice } from "./chart-with-read-notice";
import { truncationOf } from "./hooks/use-chart-data";
import type { ChartTruncation } from "./hooks/use-chart-data";

afterEach(() => {
  vi.mocked(useLocale).mockReset();
  vi.restoreAllMocks();
});

const exportFigure = vi.fn(() => Promise.resolve(new Blob()));
function Figure() {
  const register = useContext(ChartFigureRegistration);
  useEffect(() => register?.({ render: exportFigure }), [register]);
  return null;
}

function Chart({ truncation }: { truncation: ChartTruncation }) {
  const { figureSource, registerFigure } = useChartFigureRegistration();
  return (
    <ChartFigureRegistration.Provider value={registerFigure}>
      <ChartWithReadNotice truncation={truncation}>
        <Figure />
      </ChartWithReadNotice>
      <button onClick={() => void figureSource?.render({ format: "png", dpi: 300 })}>PNG</button>
    </ChartFigureRegistration.Provider>
  );
}

async function show(lng: string, truncation: ChartTruncation) {
  vi.mocked(useLocale).mockReturnValue(lng);
  const { createInstance } = await vi.importActual<typeof translations>("@repo/i18n");
  const i18n = createInstance();
  await i18n.init({
    lng,
    defaultNS: "experimentVisualizations",
    resources: {
      "en-US": { experimentVisualizations: english },
      "de-DE": { experimentVisualizations: german },
      "nl-NL": { experimentVisualizations: dutch },
    },
  });
  vi.spyOn(translations, "useTranslation").mockImplementation((ns = "common", options = {}) =>
    useTranslation(ns, options),
  );
  render(
    <I18nextProvider i18n={i18n}>
      <Chart truncation={truncation} />
    </I18nextProvider>,
  );
}

it("exports the same UTC window and missing series that the chart shows", async () => {
  await show("en-US", {
    shown: 100000,
    total: 237816,
    missingSeries: ["Yield"],
    readingWindow: {
      from: Date.UTC(2025, 10, 28, 14, 41),
      to: Date.UTC(2025, 10, 29, 23, 59),
    },
  });
  const notice =
    "Showing the newest 100,000 of 237,816 rows, from 28 Nov 2025 14:41 to 29 Nov 2025 23:59 UTC. The rows shown contain no points for Yield.";
  expectChartAndExport(notice);
});

function expectChartAndExport(notice: string) {
  expect(screen.getByText(notice)).toBeVisible();
  screen.getByText("PNG").click();
  expect(exportFigure).toHaveBeenLastCalledWith({
    format: "png",
    dpi: 300,
    truncationNotice: notice,
  });
}

it("distinguishes a numeric reading range from the other rows", async () => {
  await show("en-US", {
    keptFirst: true,
    shown: 3,
    total: 7,
    readingWindow: { from: 250, to: 1000 },
  });
  expect(
    screen.getByText(
      "Showing 3 of 7 rows. Rows without a timestamp or Unix-millisecond X are kept first. Times shown range from 250 to 1,000.",
    ),
  ).toBeVisible();
});

const start = Date.UTC(2025, 10, 27, 9);
const parent = (time: number | string | null) => ({ __openjii_reading_series: "", time });
const reading = { __openjii_reading_series: "burst", __openjii_reading_time: start + 120000 };
const keptFirst = "Rows without a timestamp or Unix-millisecond X are kept first.";
const noReadings = "No list readings fit within the limit.";

it.each([
  {
    name: "only elapsed parents fit",
    rows: [parent(250), parent(500)],
    expected: `Showing 2 of 8 rows. ${keptFirst} ${noReadings}`,
  },
  {
    name: "elapsed, epoch and null parents share the result with readings",
    rows: [parent(null), parent(start), reading, parent(250)],
    expected: `Showing 4 of 8 rows. ${keptFirst} Times shown range from 27 Nov 2025 09:00 to 27 Nov 2025 09:02 UTC.`,
  },
  {
    name: "elapsed, epoch and null parents fill the limit",
    rows: [parent(null), parent(start), parent(start + 60000), parent(250)],
    expected: `Showing 4 of 8 rows. ${keptFirst} Times shown range from 27 Nov 2025 09:00 to 27 Nov 2025 09:01 UTC. ${noReadings}`,
  },
  {
    name: "only epoch parents fit",
    rows: [parent(start), parent(start + 60000)],
    expected: `Showing the newest 2 of 8 rows, from 27 Nov 2025 09:00 to 27 Nov 2025 09:01 UTC. ${noReadings}`,
  },
  {
    name: "text timestamps are kept first even when they look like dates",
    type: "STRING",
    rows: [reading, parent("2025-11-27T09:00:00Z")],
    expected: `Showing 2 of 8 rows. ${keptFirst} Times shown range from 27 Nov 2025 09:02 to 27 Nov 2025 09:02 UTC.`,
  },
])("shows the same notice in the chart and PNG when $name", async ({ rows, type, expected }) => {
  const result = truncationOf(
    {
      rows,
      columns: [{ name: "time", type_text: type ?? "BIGINT" }],
      totalRows: 8,
      truncated: true,
    },
    [
      { role: "x", tableName: "readings", columnName: "time" },
      { role: "y", tableName: "readings", columnName: "temp" },
      { role: "y", tableName: "readings", columnName: "burst", timedList: true },
    ],
  );
  if (!result) throw new Error("Missing truncation notice");
  await show("en-US", result);
  expectChartAndExport(expected);
});

it("omits a window when a timed read hits the byte limit before any row fits", async () => {
  await show("en-US", { shown: 0, total: 10, readingWindow: null });
  expectChartAndExport("Showing 0 of 10 rows.");
});

it.each([
  [
    "de-DE",
    "Angezeigt werden 3 von 7 Zeilen. Zeilen ohne Zeitstempel oder Unix-Zeit in Millisekunden auf der X-Achse haben Vorrang. Die angezeigten Zeiten reichen von 250 bis 1.000. Für Messwerte aus Listen war kein Platz mehr.",
  ],
  [
    "nl-NL",
    "Je ziet 3 van 7 rijen. Rijen zonder tijdstempel of Unix-tijd in milliseconden op de X-as krijgen voorrang. De getoonde tijden lopen van 250 tot 1.000. Er was geen ruimte meer voor metingen uit lijsten.",
  ],
])("exports the translated priority and no-readings notice in %s", async (locale, expected) => {
  await show(locale, {
    shown: 3,
    total: 7,
    keptFirst: true,
    noReadings: true,
    readingWindow: { from: 250, to: 1000 },
  });
  expectChartAndExport(expected);
});

it("groups the bounds of a capped list and preserves fractional times", async () => {
  await show("en-US", {
    shown: 100000,
    total: 100001,
    readingWindow: { from: 1.12345, to: 100000 },
  });
  expect(
    screen.getByText(
      "Showing the 100,000 of 100,001 rows with the highest times, from 1.12345 to 100,000.",
    ),
  ).toBeVisible();
});

it.each([
  ["en-US", "Showing the 3 of 7 rows with the highest times, from 18,700 to 37,400."],
  [
    "de-DE",
    "Angezeigt werden die 3 von 7 Zeilen mit den höchsten Zeitwerten, von 18.700 bis 37.400.",
  ],
  ["nl-NL", "Je ziet de 3 van 7 rijen met de hoogste tijden, van 18.700 tot 37.400."],
])("does not call elapsed times the newest in %s and its PNG", async (lng, expected) => {
  await show(lng, { shown: 3, total: 7, readingWindow: { from: 18_700, to: 37_400 } });
  expectChartAndExport(expected);
});

it("does not call a window from an elapsed time to a date the newest", async () => {
  const to = Date.UTC(2025, 10, 27, 9);
  await show("en-US", { shown: 3, total: 7, readingWindow: { from: 250, to } });
  expectChartAndExport(
    `Showing the 3 of 7 rows with the highest times, from 250 to ${to.toLocaleString("en-US")}.`,
  );
});

it.each(["de-DE", "nl-NL"])("formats UTC reading times in %s", async (lng) => {
  await show(lng, {
    shown: 3000,
    total: 7000,
    readingWindow: {
      from: Date.UTC(2025, 10, 28, 14, 41),
      to: Date.UTC(2025, 10, 29, 23, 59),
    },
  });
  expect(screen.getByText(/3\.000.*7\.000.*14:41.*23:59 UTC/)).toBeVisible();
});

it.each([
  ["en-US", "27 Nov 2025"],
  ["de-DE", "27. Nov. 2025"],
  ["nl-NL", "27 nov 2025"],
])("tells the ends of a window within one minute apart in %s and its PNG", async (lng, day) => {
  await show(lng, {
    shown: 100,
    total: 200,
    readingWindow: {
      from: Date.UTC(2025, 10, 27, 9, 0, 1, 123),
      to: Date.UTC(2025, 10, 27, 9, 0, 59, 999),
    },
  });
  const notice = screen.getByText(
    (text) => text.includes(`${day} 09:00:01.123`) && text.includes(`${day} 09:00:59.999 UTC`),
  );
  exportFigure.mockClear();
  screen.getByRole("button", { name: "PNG" }).click();
  expect(exportFigure).toHaveBeenCalledWith(
    expect.objectContaining({ truncationNotice: notice.textContent }),
  );
});

it.each([
  ["whole seconds within a minute", 9_000, 45_000, "09:00:09", "09:00:45"],
  ["two minutes", 59_000, 61_000, "09:00", "09:01"],
  ["one instant", 9_500, 9_500, "09:00", "09:00"],
])("shows %s as precisely as needed", async (_name, from, to, start, end) => {
  const base = Date.UTC(2025, 10, 27, 9);
  await show("en-US", {
    shown: 100,
    total: 200,
    readingWindow: { from: base + from, to: base + to },
  });
  expect(
    screen.getByText(new RegExp(`from 27 Nov 2025 ${start} to 27 Nov 2025 ${end} UTC\\.$`)),
  ).toBeInTheDocument();
});
