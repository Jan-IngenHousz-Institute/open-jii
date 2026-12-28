"use client";

import { formatLocaleNumber } from "@/util/format-locale-number";
import { useContext, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { useLocale } from "~/hooks/useLocale";

import { useTranslation } from "@repo/i18n";
import type { ChartFigureSource } from "@repo/ui/components/charts/figure-export";
import { ChartFigureRegistration } from "@repo/ui/components/charts/figure-export-context";

import type { SkippedFilter } from "../../experiment-dashboards/dashboard-filters-context";
import { SkippedFiltersNotice } from "../../experiment-dashboards/widgets/shell/skipped-filters-notice";
import { ChartResolutionNotice } from "./chart-resolution-notice";
import type { ChartResolution } from "./chart-resolution-notice";
import { isEpochTime } from "./data/reading-time";
import type { ChartTruncation } from "./hooks/use-chart-data";

interface ChartWithReadNoticeProps {
  notice?: string;
  truncation?: ChartTruncation;
  resolution?: ChartResolution;
  skippedFilters?: SkippedFilter[];
  children: ReactNode;
}

/** The chart with any read status or chart-specific notice below it. */
export function ChartWithReadNotice({
  notice,
  truncation,
  resolution,
  skippedFilters = [],
  children,
}: ChartWithReadNoticeProps) {
  const { t } = useTranslation("experimentVisualizations");
  const locale = useLocale();
  let truncationNotice: string | undefined;
  if (truncation) {
    const { shown, total, readingWindow, keptFirst, noReadings, missingSeries } = truncation;
    const counts = {
      shown: formatLocaleNumber(shown, locale),
      total: formatLocaleNumber(total, locale),
    };
    if (readingWindow) {
      const { from, to } = readingWindow;
      const utc = isEpochTime(from) && isEpochTime(to);
      const format = (time: number) =>
        utc
          ? formatUtc(time, locale, clockLength(from, to))
          : time.toLocaleString(locale, { maximumSignificantDigits: 17 });
      const bounds = {
        from: format(from),
        to: format(to) + (utc ? " UTC" : ""),
      };
      truncationNotice = keptFirst
        ? `${t("charts.keptFirst", counts)} ${t("charts.timeRange", bounds)}`
        : t(utc ? "charts.newestWindow" : "charts.highestWindow", { ...counts, ...bounds });
    } else if (keptFirst) {
      truncationNotice = t("charts.keptFirst", counts);
    } else {
      truncationNotice = t(readingWindow === null ? "charts.rowCount" : "charts.truncated", counts);
    }
    if (noReadings) {
      truncationNotice += ` ${t("charts.noReadings")}`;
    } else if (missingSeries?.length) {
      truncationNotice += ` ${t("charts.missingSeries", { series: missingSeries.join(", ") })}`;
    }
  }

  const registerFigure = useContext(ChartFigureRegistration);
  const noticeRef = useRef(truncationNotice);
  useEffect(() => {
    noticeRef.current = truncationNotice;
  }, [truncationNotice]);
  const registerWithNotice = useMemo(() => {
    if (!registerFigure) return null;
    return (source: ChartFigureSource) =>
      registerFigure({
        render: (options) =>
          source.render(
            noticeRef.current ? { ...options, truncationNotice: noticeRef.current } : options,
          ),
      });
  }, [registerFigure]);

  const shownResolution =
    resolution?.isReduced || resolution?.isShowingAll ? resolution : undefined;
  const chart = (
    <ChartFigureRegistration.Provider value={registerWithNotice}>
      {children}
    </ChartFigureRegistration.Provider>
  );
  if (!notice && !shownResolution && !truncation && skippedFilters.length === 0) {
    return chart;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">{chart}</div>
      {skippedFilters.length > 0 && <SkippedFiltersNotice skippedFilters={skippedFilters} />}
      {shownResolution ? (
        <ChartResolutionNotice resolution={shownResolution} truncationNotice={truncationNotice} />
      ) : (
        truncationNotice && (
          <p className="text-muted-foreground shrink-0 px-3 py-2 text-xs">{truncationNotice}</p>
        )
      )}
      {notice && <p className="text-muted-foreground shrink-0 px-3 py-2 text-xs">{notice}</p>}
    </div>
  );
}

/** Minutes, unless the window lies within one: then seconds or milliseconds tell its ends apart. */
function clockLength(from: number, to: number) {
  const minute = 60_000;
  if (from === to || Math.floor(from / minute) !== Math.floor(to / minute)) return "09:00".length;
  const wholeSeconds = from % 1000 === 0 && to % 1000 === 0;
  return wholeSeconds ? "09:00:00".length : "09:00:00.000".length;
}

function formatUtc(time: number, locale: string, length: number) {
  const date = new Date(time);
  const day = date.toLocaleDateString(locale === "en-US" ? "en-GB" : locale, {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return `${day} ${date.toISOString().slice(11, 11 + length)}`;
}
