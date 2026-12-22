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
  const counts = truncation && {
    shown: formatLocaleNumber(truncation.shown, locale),
    total: formatLocaleNumber(truncation.total, locale),
  };
  const readingWindow = truncation?.readingWindow;
  let message: string | undefined;
  if (readingWindow) {
    const { from, to, readingsOnly } = readingWindow;
    const utc = isEpochTime(from) && isEpochTime(to);
    const format = (time: number) =>
      utc ? formatUtc(time, locale) : time.toLocaleString(locale, { maximumSignificantDigits: 17 });
    message = t(readingsOnly ? "charts.newestReadings" : "charts.newestWindow", {
      ...counts,
      from: format(from),
      to: format(to) + (utc ? " UTC" : ""),
    });
  } else if (counts) {
    message = t(readingWindow === null ? "charts.newestRows" : "charts.truncated", counts);
  }

  const truncationNotice = truncation?.missingSeries?.length
    ? `${message} ${t("charts.missingSeries", { series: truncation.missingSeries.join(", ") })}`
    : message;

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

function formatUtc(time: number, locale: string) {
  const date = new Date(time);
  const day = date.toLocaleDateString(locale === "en-US" ? "en-GB" : locale, {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return `${day} ${date.toISOString().slice(11, 16)}`;
}
