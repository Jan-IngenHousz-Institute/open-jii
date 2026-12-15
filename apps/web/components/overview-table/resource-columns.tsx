import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { LocalTime } from "@/components/shared/local-time";
import { VisibilityBadge } from "@/components/visibility/visibility-badge";
import type { ReactNode } from "react";

import type { ResourceKind, ResourceSeries } from "@repo/api/domains/metrics/metrics.schema";
import type { Visibility } from "@repo/api/domains/visibility/visibility.schema";
import { Badge } from "@repo/ui/components/badge";
import { RichTextRenderer } from "@repo/ui/components/rich-text-renderer";
import { cn } from "@repo/ui/lib/utils";

import type { OverviewTableColumn } from "./overview-table";
import { overviewTableText } from "./overview-table";
import { ResourceMetricsCell } from "./resource-metrics-cell";

interface ResourceRow {
  name: string;
  visibility: Visibility;
  description: string | null;
  sortOrder?: number | null;
}

export function resourceNameColumn<T extends ResourceRow>(
  header: string,
  options: {
    preferredLabel?: string;
    summary?: (row: T) => ReactNode;
    /** Shown after the name's own badges. */
    badges?: (row: T) => ReactNode;
  } = {},
): OverviewTableColumn<T, "name"> {
  return {
    header,
    sortId: "name",
    cell: (row, href) => (
      <>
        <div className="flex min-w-0 items-center gap-2">
          <IntentLink
            href={href}
            title={row.name}
            onClick={(event) => event.stopPropagation()}
            className={cn(
              "focus-visible:ring-primary/40 focus-visible:outline-hidden min-w-0 truncate text-[13px] font-semibold hover:underline focus-visible:ring-2",
              overviewTableText.strong,
            )}
          >
            {row.name}
          </IntentLink>
          {options.preferredLabel && row.sortOrder != null && (
            <Badge className="bg-secondary/30 text-primary shrink-0">
              {options.preferredLabel}
            </Badge>
          )}
          <VisibilityBadge visibility={row.visibility} privateOnly className="shrink-0" />
          {options.badges?.(row)}
        </div>
        {options.summary ? (
          options.summary(row)
        ) : (
          <div className={cn("mt-0.5 overflow-hidden text-[13px]", overviewTableText.muted)}>
            <RichTextRenderer
              content={row.description ?? " "}
              className="whitespace-normal break-words"
              truncate
              maxLines={2}
            />
          </div>
        )}
      </>
    ),
  };
}

export function activityColumn(
  header: string,
  kind: ResourceKind,
): OverviewTableColumn<{ activity?: ResourceSeries | null }, "activity"> {
  return {
    header,
    sortId: "activity",
    className: "hidden w-48 lg:table-cell",
    cell: (row) => (
      <ResourceMetricsCell activity={row.activity ?? null} windowDays={30} kind={kind} />
    ),
  };
}

export function updatedColumn(
  header: string,
  locale: string,
  width = "w-40",
): OverviewTableColumn<{ updatedAt: string }, "updated"> {
  return {
    header,
    sortId: "updated",
    className: cn("hidden lg:table-cell", width),
    cell: (row) => (
      <span className={cn("text-[13px] tabular-nums", overviewTableText.muted)}>
        <LocalTime value={row.updatedAt} locale={locale} />
      </span>
    ),
  };
}
