import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table";

import { seedImportColumns } from "../../modules/seeds/core/models/import.ts";
import type { SeedImportPreviewRow } from "../../modules/seeds/core/models/import.ts";

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, SeedImportPreviewRow>();
const columns = helper.columns([
  helper.accessor("row", { header: "CSV line" }),
  helper.accessor("state", {
    header: "State",
    cell: ({ row }) => (
      <span
        className={row.original.state === "error" ? "font-medium text-destructive" : "font-medium"}
      >
        {row.original.state === "new"
          ? "New"
          : row.original.state === "matching"
            ? "Matching"
            : "Error"}
      </span>
    ),
  }),
  helper.accessor((r) => r.cells.lot_code, {
    id: "lot",
    header: "Lot / packet",
    cell: ({ row }) => (
      <div className="font-mono whitespace-pre-wrap">
        <div>{row.original.cells.lot_code || "Unknown"}</div>
        <div>{row.original.cells.packet_code || "Unknown"}</div>
      </div>
    ),
  }),
  helper.accessor((r) => r.cells.genotype_code, {
    id: "genotype",
    header: "Genotype",
    cell: ({ row }) => (
      <div className="whitespace-pre-wrap">
        <div>
          {row.original.cells.genotype_code ||
            (row.original.state === "matching" ? "Unchanged" : "Unassigned")}
        </div>
        <div>{row.original.cells.genotype_name}</div>
      </div>
    ),
  }),
  helper.accessor((r) => r.cells.opening_amount, {
    id: "amount",
    header: "Opening stock",
    cell: ({ row }) => (
      <span className="whitespace-pre-wrap">
        {row.original.cells.opening_amount.trim() ||
          (row.original.state === "matching" ? "No stock added" : "Unknown")}{" "}
        {row.original.cells.unit || "(unit missing)"}
      </span>
    ),
  }),
  helper.accessor(
    (r) =>
      [r.cells.storage_room, r.cells.storage_cabinet, r.cells.storage_box]
        .filter(Boolean)
        .join(" / ") || "Unknown",
    { id: "place", header: "Storage" },
  ),
  helper.accessor((r) => r.errors.join("; "), {
    id: "errors",
    header: "Problems / details",
    cell: ({ row }) => (
      <div className="max-w-md space-y-2 whitespace-normal">
        {row.original.errors.length > 0 && (
          <ul className="list-inside list-disc text-destructive">
            {row.original.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        )}
        <details>
          <summary className="cursor-pointer text-primary underline">
            All fields for line {row.original.row}
          </summary>
          <dl className="min-w-64 space-y-2 py-2">
            {seedImportColumns.map((key) => (
              <div
                key={key}
                className="grid grid-cols-1 gap-1 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)] sm:gap-2"
              >
                <dt>{key.replaceAll("_", " ")}</dt>
                <dd className="font-mono break-words whitespace-pre-wrap">
                  {row.original.cells[key].trim() ? row.original.cells[key] : "Not supplied"}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    ),
  }),
]);
export function SeedImportPreviewTable({ rows }: { rows: SeedImportPreviewRow[] }) {
  const table = useTable({
    features,
    columns,
    data: rows,
    getRowId: (row) => String(row.row),
  });
  return (
    <section aria-label="Seed import preview" className="min-w-0">
      <Table scrollRegionLabel="Seed import rows">
        <caption className="sr-only">
          Every imported row, its matching state and errors. Expand All fields to review exact
          origin and agreement text.
        </caption>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => (
                <TableHead key={header.id} scope="col">
                  {!header.isPlaceholder && <table.FlexRender header={header} />}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow key={row.id}>
              {row.getAllCells().map((cell) => (
                <TableCell key={cell.id} className="align-top">
                  <table.FlexRender cell={cell} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
