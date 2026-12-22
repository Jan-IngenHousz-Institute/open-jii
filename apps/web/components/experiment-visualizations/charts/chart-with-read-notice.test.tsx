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
      readingsOnly: false,
    },
  });
  const notice =
    "Showing the newest 100,000 of 237,816 rows, from 28 Nov 2025 14:41 to 29 Nov 2025 23:59 UTC. The rows shown contain no points for Yield.";
  expect(screen.getByText(notice)).toBeVisible();
  screen.getByText("PNG").click();
  expect(exportFigure).toHaveBeenLastCalledWith({
    format: "png",
    dpi: 300,
    truncationNotice: notice,
  });
});

it("distinguishes a numeric reading range from the other rows", async () => {
  await show("en-US", {
    shown: 3,
    total: 7,
    readingWindow: { from: 250, to: 1000, readingsOnly: true },
  });
  expect(
    screen.getByText("Showing the newest 3 of 7 rows. Reading times range from 250 to 1,000."),
  ).toBeVisible();
});

it("groups the bounds of a capped list and preserves fractional times", async () => {
  await show("en-US", {
    shown: 100000,
    total: 100001,
    readingWindow: { from: 1.12345, to: 100000, readingsOnly: false },
  });
  expect(
    screen.getByText("Showing the newest 100,000 of 100,001 rows, from 1.12345 to 100,000."),
  ).toBeVisible();
});

it.each(["de-DE", "nl-NL"])("formats UTC reading times in %s", async (lng) => {
  await show(lng, {
    shown: 3000,
    total: 7000,
    readingWindow: {
      from: Date.UTC(2025, 10, 28, 14, 41),
      to: Date.UTC(2025, 10, 29, 23, 59),
      readingsOnly: true,
    },
  });
  expect(screen.getByText(/3\.000.*7\.000.*14:41.*23:59 UTC/)).toBeVisible();
});
