"use client";

import { formatLocaleNumber } from "@/util/format-locale-number";
import { useContext, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { useLocale } from "~/hooks/useLocale";

import { useTranslation } from "@repo/i18n";
import type { ChartFigureSource } from "@repo/ui/components/charts/figure-export";
import { ChartFigureRegistration } from "@repo/ui/components/charts/figure-export-context";

import type { SkippedDashboardFilter } from "../../experiment-dashboards/dashboard-filters-context";
import { SkippedFiltersNotice } from "../../experiment-dashboards/widgets/shell/skipped-filters-notice";
import { ChartResolutionNotice } from "./chart-resolution-notice";
import type { ChartResolution } from "./chart-resolution-notice";
import type { ChartTruncation } from "./hooks/use-chart-data";

interface ChartWithReadNoticeProps {
  truncation?: ChartTruncation;
  resolution?: ChartResolution;
  skippedFilters?: SkippedDashboardFilter[];
  children: ReactNode;
}

/**
 * The chart alone when it draws every row it read with every dashboard filter applied; otherwise the
 * chart with a line under it for each thing it leaves out.
 */
export function ChartWithReadNotice({
  truncation,
  resolution,
  skippedFilters = [],
  children,
}: ChartWithReadNoticeProps) {
  const { t } = useTranslation("experimentVisualizations");
  const locale = useLocale();
  const truncationNotice = truncation
    ? t("charts.truncated", {
        shown: formatLocaleNumber(truncation.shown, locale),
        total: formatLocaleNumber(truncation.total, locale),
      })
    : undefined;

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
  if (!shownResolution && !truncation && skippedFilters.length === 0) {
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
    </div>
  );
}
