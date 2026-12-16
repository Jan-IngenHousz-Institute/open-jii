import type { ReactNode } from "react";

import { Badge } from "@repo/ui/components/badge";
import { Checkbox } from "@repo/ui/components/checkbox";
import { TableCell, TableRow } from "@repo/ui/components/table";

/** tickable: can be ticked; matches: nothing would change; blocked: cannot be ticked. */
export type FieldChoiceState = "tickable" | "matches" | "blocked";

/** One field as a dialog supplies it: what openJII has beside what the outside record has. */
export interface FieldChoice<K extends string> {
  key: K;
  label: string;
  current: ReactNode;
  incoming: ReactNode;
  state: FieldChoiceState;
  /** Shown beneath the incoming value: why the row cannot be ticked, or what ticking it does. */
  notes?: ReactNode;
  startsTicked: boolean;
}

const valueCell = "wrap-anywhere whitespace-normal align-top";

/** A field's row: its tick and label, the two values, and the badge when they already match. */
export function FieldChoiceRow<K extends string>({
  choice,
  ticked,
  disabled,
  tickLabel,
  alreadyMatches,
  onTickedChange,
}: {
  choice: FieldChoice<K>;
  ticked: boolean;
  disabled: boolean;
  tickLabel: string;
  alreadyMatches: string;
  onTickedChange: (ticked: boolean) => void;
}) {
  return (
    <TableRow muted={choice.state !== "tickable"}>
      {/* The tick shares the field's cell, so the table fits a phone. */}
      <TableCell className="whitespace-normal align-top">
        <span className="flex items-start gap-2">
          <Checkbox
            aria-label={tickLabel}
            checked={ticked}
            disabled={choice.state !== "tickable" || disabled}
            onCheckedChange={(checked) => onTickedChange(checked === true)}
          />
          {choice.label}
        </span>
      </TableCell>
      <TableCell className={valueCell}>{choice.current}</TableCell>
      <TableCell className={valueCell}>
        <span className="flex flex-wrap items-center gap-2">
          {choice.incoming}
          {/* Wraps in a narrow column rather than running past it. */}
          {choice.state === "matches" ? (
            <Badge variant="outline" className="max-w-full whitespace-normal">
              {alreadyMatches}
            </Badge>
          ) : null}
        </span>
        {choice.notes}
      </TableCell>
    </TableRow>
  );
}
