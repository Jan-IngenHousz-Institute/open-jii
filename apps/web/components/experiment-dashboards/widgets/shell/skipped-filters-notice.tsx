"use client";

import { DISTINCT_VALUES_MAX_LIMIT } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { useTranslation } from "@repo/i18n";

import type { FilterIssue } from "../../../data-filters/filter-operators";
import type { SkippedFilter } from "../../dashboard-filters-context";

// A filter past a read's limits is named with the limit; any other is named alone.
const LIMIT_REASON_KEYS: Partial<Record<FilterIssue, string>> = {
  tooManyValues: "widget.filterSkippedTooManyValues",
  tooManyFilters: "widget.filterSkippedTooManyFilters",
};

interface SkippedFiltersNoticeProps {
  skippedFilters: SkippedFilter[];
}

/** The line under a chart or table naming the filters it ignores. */
export function SkippedFiltersNotice({ skippedFilters }: SkippedFiltersNoticeProps) {
  const { t } = useTranslation("experimentDashboards");

  const nameOf = (filter: SkippedFilter) => {
    const key = LIMIT_REASON_KEYS[filter.reason];
    return key ? t(key, { name: filter.label, max: DISTINCT_VALUES_MAX_LIMIT }) : filter.label;
  };

  return (
    <p role="status" className="text-status-stale-foreground shrink-0 px-3 py-2 text-xs">
      {t("widget.filtersSkipped", {
        count: skippedFilters.length,
        names: skippedFilters.map(nameOf).join(", "),
      })}
    </p>
  );
}
