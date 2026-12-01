"use client";

import type { ReactNode } from "react";

import type { SkippedDashboardFilter } from "../../experiment-dashboards/dashboard-filters-context";
import { SkippedFiltersNotice } from "../../experiment-dashboards/widgets/shell/skipped-filters-notice";
import { ChartResolutionNotice } from "./chart-resolution-notice";
import type { ChartResolution } from "./chart-resolution-notice";
import { ChartTruncationNotice } from "./chart-truncation-notice";
import type { ChartTruncation } from "./hooks/use-chart-data";

interface ChartWithReadNoticeProps {
  notice?: string;
  truncation?: ChartTruncation;
  resolution?: ChartResolution;
  skippedFilters?: SkippedDashboardFilter[];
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
  const shownResolution =
    resolution?.isReduced || resolution?.isShowingAll ? resolution : undefined;
  if (!notice && !shownResolution && !truncation && skippedFilters.length === 0) {
    return <>{children}</>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">{children}</div>
      {skippedFilters.length > 0 && <SkippedFiltersNotice skippedFilters={skippedFilters} />}
      {shownResolution ? (
        <ChartResolutionNotice resolution={shownResolution} truncation={truncation} />
      ) : (
        truncation && <ChartTruncationNotice truncation={truncation} />
      )}
      {notice && <p className="text-muted-foreground shrink-0 px-3 py-2 text-xs">{notice}</p>}
    </div>
  );
}
