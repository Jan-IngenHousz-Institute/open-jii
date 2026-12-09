"use client";

import {
  columnSizingFeature,
  columnVisibilityFeature,
  createPaginatedRowModel,
  rowPaginationFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { KeyRound, MoreHorizontal, PencilIcon, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@repo/ui/components/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table";
import { cn } from "@repo/ui/lib/utils";

import { EditableCell } from "./editable-cell";
import type { MetadataColumn, MetadataRow } from "./types";

const metadataTableFeatures = tableFeatures({
  columnSizingFeature,
  columnVisibilityFeature,
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
});

interface MetadataTableProps {
  columns: MetadataColumn[];
  rows: MetadataRow[];
  identifierColumnId: string | null;
  onUpdateCell: (rowId: string, columnId: string, value: string | number | null) => void;
  onDeleteRow: (rowId: string) => void;
  onDeleteColumn: (columnId: string) => void;
  onRenameColumn: (columnId: string, newName: string) => void;
  onSetIdentifierColumn: (columnId: string | null) => void;
  pageSize?: number;
  disabled?: boolean;
}

export function MetadataTable({
  columns: metaColumns,
  rows,
  identifierColumnId,
  onUpdateCell,
  onDeleteRow,
  onDeleteColumn,
  onRenameColumn,
  onSetIdentifierColumn,
  pageSize = 10,
  disabled = false,
}: MetadataTableProps) {
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize,
  });

  const columns = useMemo<ColumnDef<typeof metadataTableFeatures, MetadataRow>[]>(() => {
    const cols: ColumnDef<typeof metadataTableFeatures, MetadataRow>[] = metaColumns.map((col) => {
      const isIdentifier = identifierColumnId === col.id;
      return {
        id: col.id,
        accessorKey: col.id,
        header: () => (
          <div
            className={cn(
              "flex items-center justify-between gap-2",
              isIdentifier && "text-primary",
            )}
          >
            <span className="flex items-center gap-1.5 font-medium">
              {isIdentifier && <KeyRound className="h-3.5 w-3.5" />}
              {col.name}
            </span>
            {!disabled && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 w-6 p-0"
                    aria-label="Column options"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={() => {
                      onSetIdentifierColumn(isIdentifier ? null : col.id);
                    }}
                  >
                    <KeyRound className="mr-2 h-4 w-4" />
                    {isIdentifier ? "Remove as identifier" : "Set as identifier"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      const newName = prompt("Enter new column name:", col.name);
                      if (newName && newName !== col.name) {
                        onRenameColumn(col.id, newName);
                      }
                    }}
                  >
                    <PencilIcon className="mr-2 h-4 w-4" />
                    Rename column
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={() => onDeleteColumn(col.id)}>
                    <Trash2 className="mr-2 h-4 w-4" />
                    Delete column
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        ),
        cell: ({ row }) => (
          <EditableCell
            value={row.getValue(col.id)}
            rowId={row.original._id}
            columnId={col.id}
            type={col.type}
            onUpdate={onUpdateCell}
            disabled={disabled}
          />
        ),
      };
    });

    if (!disabled) {
      cols.push({
        id: "actions",
        header: "",
        size: 50,
        meta: { isActionsColumn: true },
        cell: ({ row }) => (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-destructive h-8 w-8 p-0"
            onClick={() => onDeleteRow(row.original._id)}
            aria-label="Delete row"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        ),
      });
    }

    return cols;
  }, [
    metaColumns,
    identifierColumnId,
    onUpdateCell,
    onDeleteRow,
    onDeleteColumn,
    onRenameColumn,
    onSetIdentifierColumn,
    disabled,
  ]);

  const table = useTable({
    features: metadataTableFeatures,
    data: rows,
    columns,
    onPaginationChange: setPagination,
    state: { pagination },
  });

  const totalPages = table.getPageCount();

  if (metaColumns.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-lg border border-dashed">
        <p className="text-muted-foreground text-sm">
          No metadata yet. Import data or add columns to get started.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 overflow-hidden" data-shortcut-list="">
      <div className="relative overflow-auto rounded-lg border">
        <Table className="w-max min-w-full">
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const isActionsColumn = header.column.id === "actions";
                  const isIdentifierColumn = header.column.id === identifierColumnId;
                  return (
                    <TableHead
                      key={header.id}
                      style={{ width: header.column.columnDef.size }}
                      className={cn(
                        isActionsColumn &&
                          "bg-background sticky right-0 shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.1)]",
                        isIdentifierColumn && "bg-primary/10",
                      )}
                    >
                      {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length}
                  className="text-muted-foreground h-24 text-center"
                >
                  No rows. Add a row to get started.
                </TableCell>
              </TableRow>
            ) : (
              table.getRowModel().rows.map((row) => (
                <TableRow key={row.id}>
                  {row.getVisibleCells().map((cell) => {
                    const isActionsColumn = cell.column.id === "actions";
                    const isIdentifierColumn = cell.column.id === identifierColumnId;
                    return (
                      <TableCell
                        key={cell.id}
                        className={cn(
                          "p-0",
                          isActionsColumn &&
                            "bg-background sticky right-0 shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.1)]",
                          isIdentifierColumn && "bg-primary/5",
                        )}
                      >
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-muted-foreground text-sm">
            {rows.length} row{rows.length !== 1 ? "s" : ""}
          </p>
          <Pagination>
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  data-shortcut-previous=""
                  aria-disabled={!table.getCanPreviousPage()}
                  className={cn(
                    "border",
                    !table.getCanPreviousPage() &&
                      "pointer-events-none cursor-not-allowed opacity-50",
                  )}
                  onClick={() => table.previousPage()}
                />
              </PaginationItem>
              <PaginationItem>
                <span className="px-4 text-sm">
                  Page {pagination.pageIndex + 1} of {totalPages}
                </span>
              </PaginationItem>
              <PaginationItem>
                <PaginationNext
                  data-shortcut-next=""
                  aria-disabled={!table.getCanNextPage()}
                  className={cn(
                    "border",
                    !table.getCanNextPage() && "pointer-events-none cursor-not-allowed opacity-50",
                  )}
                  onClick={() => table.nextPage()}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      )}
    </div>
  );
}
