import type { z } from "zod";

import type { zListExperimentTablesToolOutput } from "@repo/api/domains/experiment/data/experiment-data.tools.schema";

type Tables = z.infer<typeof zListExperimentTablesToolOutput>["tables"];
type Column = Tables[number]["columns"][number];
type ListedTable = Omit<Tables[number], "columns"> & {
  missingColumns?: number;
  columns: Record<string, string[]>;
};
interface TableList {
  value: { tables: ListedTable[] };
  note?: { shortened: string };
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
// `"missingColumns":12345,`
const MISSING_BYTES = 24;

const COLUMNS_MISSING =
  "This list names every table, but not every column. `missingColumns` says how many a table has besides those named here. To see them all, call experiments.getExperimentTableColumns for that table.";

/** The names under their type, so a long type is written once for each table. */
function byType(columns: Column[]): Record<string, string[]> {
  const names: Record<string, string[]> = {};
  for (const { name, type_text: type } of columns) (names[type] ??= []).push(name);
  return names;
}

/** The first columns that fit. */
function fitting(columns: Column[], room: number): Column[] {
  const types = new Set<string>();
  let size = 2;
  let kept = 0;
  for (const { name, type_text: type } of columns) {
    size += bytes(name) + 1 + (types.has(type) ? 0 : bytes(type) + 4);
    if (size > room) break;
    types.add(type);
    kept += 1;
  }
  return columns.slice(0, kept);
}

/**
 * The tables of an experiment as the model reads them. When not everything fits, every table is
 * still named, and they share the room for columns: what a short one leaves goes to the longer
 * ones. Null when the names alone do not fit.
 */
export function tableList(tables: Tables, maxBytes: number): TableList | null {
  const whole = tables.map(({ columns, ...table }) => ({ ...table, columns: byType(columns) }));
  if (bytes({ tables: whole }) <= maxBytes) return { value: { tables: whole } };

  const named = tables.map(({ columns: _, ...table }) => ({ ...table, columns: {} }));
  let room = maxBytes - bytes({ tables: named }) - tables.length * MISSING_BYTES;
  if (room < 0) return null;

  const shown = new Map<string, Column[]>();
  const shortestFirst = tables
    .map(({ identifier, columns }) => ({ identifier, columns, size: bytes(byType(columns)) }))
    .sort((a, b) => a.size - b.size);
  for (const [index, { identifier, columns }] of shortestFirst.entries()) {
    const kept = fitting(columns, Math.floor(room / (tables.length - index)));
    shown.set(identifier, kept);
    room -= bytes(byType(kept));
  }

  const listed = tables.map(({ columns, ...table }) => {
    const kept = shown.get(table.identifier) ?? [];
    const missingColumns = columns.length - kept.length;
    return { ...table, ...(missingColumns > 0 && { missingColumns }), columns: byType(kept) };
  });
  return { value: { tables: listed }, note: { shortened: COLUMNS_MISSING } };
}
