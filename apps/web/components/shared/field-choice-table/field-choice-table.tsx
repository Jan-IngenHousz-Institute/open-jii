"use client";

import { useState } from "react";
import type { ReactNode } from "react";

import { Table, TableBody, TableHead, TableHeader, TableRow } from "@repo/ui/components/table";

import { FieldChoiceRow } from "./field-choice-row";
import type { FieldChoice } from "./field-choice-row";

function startingTicks<K extends string>(choices: FieldChoice<K>[]): K[] {
  return choices
    .filter((choice) => choice.state === "tickable" && choice.startsTicked)
    .map((choice) => choice.key);
}

/**
 * A table of fields to copy from an outside record, each with what openJII has now beside what
 * the record has and a tick. It keeps the ticks: it opens with the rows that start ticked, and
 * hands `children` the table and the ticked keys in the rows' order, for the dialog to place
 * and to act on. A row that can no longer be ticked drops its tick.
 *
 * `choices` may depend on the ticks, as one row's offer can depend on another being ticked, so
 * the opening ticks are read once more from the rows they give.
 */
export function FieldChoiceTable<K extends string>({
  choices,
  headings,
  tickLabel,
  alreadyMatches,
  disabled,
  children,
}: {
  choices: (ticked: readonly K[]) => FieldChoice<K>[];
  headings: { field: string; current: string; incoming: string };
  tickLabel: (label: string) => string;
  alreadyMatches: string;
  /** Holds every tick as it is, while the dialog's request runs. */
  disabled: boolean;
  children: (choice: { table: ReactNode; selected: K[] }) => ReactNode;
}) {
  const [ticked, setTicked] = useState<K[]>(() =>
    startingTicks(choices(startingTicks(choices([])))),
  );
  const rows = choices(ticked);
  const selected = rows
    .filter((row) => row.state === "tickable" && ticked.includes(row.key))
    .map((row) => row.key);

  const setRowTicked = (key: K, isTicked: boolean) =>
    setTicked((current) => {
      const next = isTicked ? [...current, key] : current.filter((other) => other !== key);
      const tickable = new Set(
        choices(next)
          .filter((row) => row.state === "tickable")
          .map((row) => row.key),
      );
      // One pass is enough while no row depends on the tick of a row that itself depends on one.
      return next.filter((other) => tickable.has(other));
    });

  const table = (
    // Fixed columns, so a long value is wrapped or cut rather than widening the table.
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-28 whitespace-normal sm:w-36">{headings.field}</TableHead>
          <TableHead className="w-1/3 whitespace-normal">{headings.current}</TableHead>
          <TableHead className="whitespace-normal">{headings.incoming}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <FieldChoiceRow
            key={row.key}
            choice={row}
            ticked={selected.includes(row.key)}
            disabled={disabled}
            tickLabel={tickLabel(row.label)}
            alreadyMatches={alreadyMatches}
            onTickedChange={(isTicked) => setRowTicked(row.key, isTicked)}
          />
        ))}
      </TableBody>
    </Table>
  );

  return children({ table, selected });
}
