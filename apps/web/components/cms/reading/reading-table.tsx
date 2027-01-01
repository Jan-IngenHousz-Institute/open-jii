import type { Block, Inline, TopLevelBlock } from "@contentful/rich-text-types";
import { BLOCKS } from "@contentful/rich-text-types";
import type { ReactNode } from "react";

import { cn } from "@repo/ui/lib/utils";

import { isMarked, plainText } from "./rich-text";

interface ReadingTableProps {
  table: Block | Inline;
  label: string;
  renderBlocks: (blocks: TopLevelBlock[]) => ReactNode;
}

const isHeaderCell = (cell: Block) => cell.nodeType === BLOCKS.TABLE_HEADER_CELL;
const startsWithNumber = (cell: Block | undefined) =>
  cell !== undefined && /^\s*[-+\u2212\u2013]?\d/.test(plainText(cell));

/** A table between thin lines. It scrolls inside its own box, which the keyboard can reach. */
export function ReadingTable({ table, label, renderBlocks }: ReadingTableProps) {
  const rows = (table.content as Block[]).map((row) => row.content as Block[]);
  if (rows.length === 0) return null;
  // Older tables have a bold first row where the editor did not switch the header row on.
  const hasHead =
    rows.length > 1 && rows[0].every((cell) => isHeaderCell(cell) || isMarked(cell, "bold"));
  const head = hasHead ? rows[0] : null;
  const body = hasHead ? rows.slice(1) : rows;
  const isNumeric = rows[0].map(
    (_cell, column) => column > 0 && body.every((row) => startsWithNumber(row[column])),
  );
  // Safari squeezes a column of short names to one word a line, beside a column of long text.
  const hasNames =
    !isNumeric.includes(true) && body.every(([cell]) => plainText(cell).length <= 24);
  const cellClass = (column: number) =>
    cn(
      "border-border border-b py-[13px] pr-5 text-left align-top",
      isNumeric[column] && "pr-3 text-right tabular-nums",
      hasNames && column === 0 && "min-w-[6.25rem] sm:[&_p]:whitespace-nowrap",
    );
  const contentOf = (cell: Block) => renderBlocks(cell.content as TopLevelBlock[]);

  return (
    <div role="region" aria-label={label} tabIndex={0} className="max-w-[52rem] overflow-x-auto">
      <table
        className="w-full border-collapse text-base leading-[1.45] [overflow-wrap:normal] sm:text-[1.0625rem] sm:leading-[1.45] [&_p]:max-w-none"
        style={{ minWidth: `${Math.min(rows[0].length, 6) * 6}rem` }}
      >
        {head && (
          <thead className="text-muted-foreground text-[0.95rem] [&_strong]:font-medium">
            <tr>
              {head.map((cell, column) => (
                <th key={column} scope="col" className={cn(cellClass(column), "font-medium")}>
                  {contentOf(cell)}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {body.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) =>
                isHeaderCell(cell) ? (
                  <th key={column} scope="row" className={cn(cellClass(column), "font-semibold")}>
                    {contentOf(cell)}
                  </th>
                ) : (
                  <td key={column} className={cellClass(column)}>
                    {contentOf(cell)}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
