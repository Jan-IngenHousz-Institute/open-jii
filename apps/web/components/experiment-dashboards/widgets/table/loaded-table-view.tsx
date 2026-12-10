"use client";

import { dataTableFeatures } from "@/components/data-table/data-table-features";
import {
  DataTableRows,
  DataTableHeader,
  formatValue,
  LoadingRows,
} from "@/components/data-table/data-table-utils";
import { useExperimentData } from "@/hooks/experiment/useExperimentData/useExperimentData";
import { useExperimentTables } from "@/hooks/experiment/useExperimentTables/useExperimentTables";
import { useTable } from "@tanstack/react-table";
import { AlertCircle } from "lucide-react";
import { useMemo, useState } from "react";

import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { useTranslation } from "@repo/i18n";
import { Table, TableBody } from "@repo/ui/components/table";

import { useReadFilters } from "../../dashboard-filters-context";
import { SkippedFiltersNotice } from "../shell/skipped-filters-notice";
import { WidgetEmptyState } from "../shell/widget-empty-state";
import { projectAndOrderColumns, readColumnsFor } from "./loaded-table-columns";
import { SkeletonTableHeader } from "./skeleton-table-header";
import { TablePaginationFooter } from "./table-pagination-footer";
import { useTableSort } from "./use-table-sort";

const SKELETON_FALLBACK_COLUMN_COUNT = 6;

export interface LoadedTableViewProps {
  tableName: string;
  pageSize: number;
  experimentId: string;
  selectedColumns?: string[];
  widgetFilters?: ExperimentDataFilter[];
}

/** A read the API refused as malformed, as it does when a column no longer exists. */
function isBadRequest(error: unknown): boolean {
  return typeof error === "object" && error !== null && "status" in error && error.status === 400;
}

export function LoadedTableView({
  tableName,
  pageSize,
  experimentId,
  selectedColumns,
  widgetFilters,
}: LoadedTableViewProps) {
  const { t } = useTranslation("experimentDashboards");
  const { tables } = useExperimentTables(experimentId);
  const tableMeta = tables?.find((tbl) => tbl.identifier === tableName);

  const [page, setPage] = useState(1);
  const { sortColumn, sortDirection, handleSort } = useTableSort(tableMeta?.defaultSortColumn);

  const { filters: mergedFilters, skipped: skippedFilters } = useReadFilters(
    tableName,
    widgetFilters,
  );

  // Content-hash so identical filters with a new array ref don't reset page.
  const filtersKey = JSON.stringify(mergedFilters ?? []);
  const pageResetKey = JSON.stringify([tableName, pageSize, filtersKey]);
  const [pageResetKeySeen, setPageResetKeySeen] = useState(pageResetKey);
  if (pageResetKeySeen !== pageResetKey) {
    setPageResetKeySeen(pageResetKey);
    setPage(1);
  }

  // Reading only the shown columns spares the warehouse extracting every payload field. A column
  // the table no longer has fails that read, and from then on the widget reads every column rather
  // than paying for the failure again on each page. A filter the API cannot read fails the same
  // way, so new filters get the shown columns again.
  const [rejectedFiltersKey, setRejectedFiltersKey] = useState<string | null>(null);
  const isProjectionRejected = rejectedFiltersKey === filtersKey;
  const readColumns = isProjectionRejected
    ? undefined
    : readColumnsFor(selectedColumns, sortColumn, tableMeta?.errorColumn);

  const { tableMetadata, tableRows, isLoading, error } = useExperimentData({
    experimentId,
    page,
    pageSize,
    tableName,
    orderBy: sortColumn,
    orderDirection: sortDirection,
    formatFunction: formatValue,
    errorColumn: tableMeta?.errorColumn,
    filters: mergedFilters,
    columns: readColumns,
  });

  const isRejectingProjection = readColumns !== undefined && isBadRequest(error);
  if (isRejectingProjection) {
    setRejectedFiltersKey(filtersKey);
  }

  // Stable ref: while loading `tableRows` is undefined, and a fresh `[]` each
  // render makes react-table's autoReset re-fire forever (microtask loop).
  const rows = useMemo(() => tableRows ?? [], [tableRows]);
  const totalPages = tableMetadata?.totalPages ?? 1;
  const columns = useMemo(
    () => projectAndOrderColumns(tableMetadata?.columns, selectedColumns),
    [tableMetadata?.columns, selectedColumns],
  );

  const table = useTable({
    features: dataTableFeatures,
    data: rows,
    columns,
    // Pagination is server-side (`page` state + query), so react-table's
    // page auto-reset is both redundant and the trigger for the loop above.
    manualPagination: true,
    autoResetPageIndex: false,
  });

  // A failed read names the filters it left out as well as a loaded one does.
  const skippedNotice = skippedFilters.length > 0 && (
    <SkippedFiltersNotice skippedFilters={skippedFilters} />
  );

  if (error) {
    return (
      <div className="flex h-full min-h-0 flex-col text-xs">
        <div className="min-h-0 flex-1">
          <WidgetEmptyState
            icon={AlertCircle}
            title={t("widget.tableLoadFailed")}
            description={t("widget.tableLoadFailedDescription")}
          />
        </div>
        {skippedNotice}
      </div>
    );
  }

  const isInitialHeaderLoad = isLoading && columns.length === 0;
  const skeletonColumnCount = columns.length > 0 ? columns.length : SKELETON_FALLBACK_COLUMN_COUNT;
  const showFooter = isLoading || totalPages > 1;

  return (
    <div className="flex h-full min-h-0 flex-col text-xs" data-shortcut-list="">
      <div className="text-muted-foreground min-h-0 flex-1 overflow-auto [&_td]:px-2 [&_td]:py-1 [&_td_*]:!text-xs [&_th]:h-8 [&_th]:px-2">
        <Table className="w-max min-w-full text-xs">
          {isInitialHeaderLoad ? (
            <SkeletonTableHeader columnCount={SKELETON_FALLBACK_COLUMN_COUNT} />
          ) : (
            <DataTableHeader
              headerGroups={table.getHeaderGroups()}
              sortColumn={sortColumn}
              sortDirection={sortDirection}
              onSort={handleSort}
            />
          )}
          <TableBody>
            {isLoading ? (
              <LoadingRows rowCount={pageSize} columnCount={skeletonColumnCount} />
            ) : (
              <DataTableRows rows={table.getRowModel().rows} columnCount={columns.length} />
            )}
          </TableBody>
        </Table>
      </div>
      {skippedNotice}
      {showFooter && (
        <TablePaginationFooter
          page={page}
          totalPages={totalPages}
          onPageChange={setPage}
          isLoading={isLoading}
        />
      )}
    </div>
  );
}
