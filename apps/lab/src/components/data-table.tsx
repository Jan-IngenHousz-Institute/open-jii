import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createFilteredRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_text,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Dialog, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table";

import { LabDialogContent } from "./dialog-focus.tsx";

const features = tableFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns: { includesString: filterFn_includesString },
  rowSortingFeature,
  rowSelectionFeature,
  columnVisibilityFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { text: sortFn_text },
});
export interface DataColumn<T> {
  id: string;
  label: string;
  sortable?: boolean;
  value: (row: T) => string | number;
  render?: (row: T) => ReactNode;
}
export function DataTable<T extends { id: string }>({
  label,
  data,
  columns: definitions,
  selection,
  virtual = false,
  filter = "",
  filterColumns,
}: {
  label: string;
  data: T[];
  columns: DataColumn<T>[];
  selection?: (selected: T[]) => ReactNode;
  virtual?: boolean;
  filter?: string;
  filterColumns?: string[];
}) {
  const columns = useMemo(() => {
    const helper = createColumnHelper<typeof features, T>();
    return helper.columns(
      definitions.map((def) =>
        helper.accessor((row) => def.value(row), {
          id: def.id,
          header: def.label,
          enableSorting: def.sortable ?? true,
          cell: (context) => (def.render ? def.render(context.row.original) : context.getValue()),
        }),
      ),
    );
  }, [definitions]);
  const table = useTable({
    features,
    data,
    columns,
    getRowId: (row) => row.id,
    state: { globalFilter: filter },
    globalFilterFn: "includesString",
    getColumnCanGlobalFilter: (column) => filterColumns?.includes(column.id) ?? true,
  });
  const rows = table.getRowModel().rows;
  const container = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: virtual ? rows.length : 0,
    getScrollElement: () => container.current,
    estimateSize: () => 49,
    overscan: 8,
    initialRect: { width: 1000, height: 520 },
    getItemKey: (index) => rows[index].id,
  });
  const items = virtualizer.getVirtualItems();
  const rendered = virtual
    ? items.map((item) => ({ row: rows[item.index], index: item.index }))
    : rows.map((row, index) => ({ row, index }));
  const [showColumns, setShowColumns] = useState(false);
  const tableId = useId();
  const selected = table.getSelectedRowModel().rows.map((row) => row.original);
  const colSpan = table.getVisibleLeafColumns().length + (selection ? 1 : 0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <output
          className="mr-auto text-sm text-muted-foreground"
          aria-live="polite"
          aria-atomic="true"
        >
          {rows.length} rows{selection ? ` · ${selected.length} selected` : ""}
        </output>
        <Button variant="outline" size="sm" onClick={() => setShowColumns(true)}>
          Columns
        </Button>
        {selection?.(selected)}
      </div>
      <div
        ref={container}
        className={`rounded-md border ${virtual ? "max-h-[520px] overflow-auto" : "overflow-x-auto"}`}
      >
        <Table scrollRegionLabel={label}>
          <TableHeader className="sticky top-0 z-10 bg-muted">
            <TableRow>
              {selection && (
                <TableHead>
                  <Checkbox
                    aria-label="Select all rows"
                    checked={table.getIsAllRowsSelected()}
                    onCheckedChange={(value) => table.toggleAllRowsSelected(!!value)}
                  />
                </TableHead>
              )}
              {table.getHeaderGroups()[0]?.headers.map((header) => (
                <TableHead
                  key={header.id}
                  aria-sort={
                    !header.column.getCanSort()
                      ? undefined
                      : header.column.getIsSorted() === "asc"
                        ? "ascending"
                        : header.column.getIsSorted() === "desc"
                          ? "descending"
                          : "none"
                  }
                >
                  {header.column.getCanSort() ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={header.column.getToggleSortingHandler()}
                    >
                      {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                      <span aria-hidden="true">
                        {header.column.getIsSorted() === "asc"
                          ? " ↑"
                          : header.column.getIsSorted() === "desc"
                            ? " ↓"
                            : ""}
                      </span>
                    </Button>
                  ) : (
                    <span className="inline-flex px-3 text-sm font-medium">
                      {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                    </span>
                  )}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {virtual && (items[0]?.start ?? 0) > 0 && (
              <TableRow aria-hidden="true">
                <TableCell colSpan={colSpan} style={{ height: items[0].start, padding: 0 }} />
              </TableRow>
            )}
            {rendered.map(({ row, index }) => (
              <TableRow
                key={row.id}
                data-index={index}
                ref={virtual ? virtualizer.measureElement : undefined}
                data-state={row.getIsSelected() ? "selected" : undefined}
              >
                {selection && (
                  <TableCell>
                    <Checkbox
                      aria-label={`Select row ${row.id}`}
                      checked={row.getIsSelected()}
                      onCheckedChange={(value) => row.toggleSelected(!!value)}
                    />
                  </TableCell>
                )}
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    <table.FlexRender cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
            {virtual && items.length > 0 && (
              <TableRow aria-hidden="true">
                <TableCell
                  colSpan={colSpan}
                  style={{
                    height: Math.max(0, virtualizer.getTotalSize() - items[items.length - 1].end),
                    padding: 0,
                  }}
                />
              </TableRow>
            )}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={colSpan} className="py-12 text-center text-muted-foreground">
                  No matching records.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <Dialog open={showColumns} onOpenChange={setShowColumns}>
        <LabDialogContent>
          <DialogHeader>
            <DialogTitle>Visible columns</DialogTitle>
          </DialogHeader>
          {table.getAllLeafColumns().map((column) => (
            <label
              htmlFor={`${tableId}-${column.id}`}
              key={column.id}
              className="flex items-center gap-2"
            >
              <Checkbox
                id={`${tableId}-${column.id}`}
                checked={column.getIsVisible()}
                onCheckedChange={(value) => column.toggleVisibility(!!value)}
              />
              {definitions.find((def) => def.id === column.id)?.label}
            </label>
          ))}
        </LabDialogContent>
      </Dialog>
    </div>
  );
}
