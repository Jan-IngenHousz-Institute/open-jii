"use client";

import { X } from "lucide-react";
import { forwardRef } from "react";
import { ColumnName } from "~/components/experiment-data/column-name";

import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { isRelativeTimeWindow } from "@repo/api/transforms/relative-time-filter";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { cn } from "@repo/ui/lib/utils";

import { parentColumnName } from "../filter-column-path";
import { filterOperatorLabel, operatorsForColumn } from "../filter-operators";
import { ChipValue } from "./chip-value";

interface FilterChipFaceProps {
  filter: ExperimentDataFilter;
  column: ExperimentDataColumn | undefined;
  experimentId?: string;
  tableName?: string;
  onClick?: () => void;
  onRemove: () => void;
  fullWidth?: boolean;
  className?: string;
}

// forwardRef so Radix PopoverTrigger asChild can slot its positioning ref.
export const FilterChipFace = forwardRef<HTMLDivElement, FilterChipFaceProps>(
  function FilterChipFace(
    { filter, column, experimentId, tableName, onClick, onRemove, fullWidth = false, className },
    ref,
  ) {
    const { t } = useTranslation("common");
    const operators = operatorsForColumn(column);
    const opLabel = filterOperatorLabel(
      filter.operator,
      t,
      operators.find((o) => o.value === filter.operator)?.label,
    );
    const isContributor = column?.type_text === WellKnownColumnTypes.CONTRIBUTOR;
    const displayColumn = parentColumnName(filter.column);
    const columnLabel = column?.renamedFrom?.name ?? displayColumn;

    const handleRemove = (e: React.MouseEvent) => {
      e.stopPropagation();
      onRemove();
    };

    return (
      <div
        ref={ref}
        className={cn(
          "bg-background shadow-xs inline-flex h-7 items-center rounded-md border text-xs",
          isRelativeTimeWindow(filter.value) && "h-auto min-h-7",
          fullWidth && "flex w-full",
          className,
        )}
      >
        <Button
          type="button"
          variant="ghost"
          onClick={onClick}
          className={cn(
            "hover:bg-muted/50 h-full gap-1.5 rounded-r-none px-2 font-normal",
            isRelativeTimeWindow(filter.value) && "h-auto py-1",
            fullWidth ? "min-w-0 flex-1 justify-start" : "min-w-0",
          )}
        >
          <span className="min-w-0 font-medium">
            <ColumnName column={{ name: displayColumn, renamedFrom: column?.renamedFrom }} />
          </span>
          <span className="text-muted-foreground shrink-0">{opLabel}</span>
          <ChipValue
            filter={filter}
            isContributor={isContributor}
            fullWidth={fullWidth}
            parentColumn={column?.sourceTable?.columnName ?? displayColumn}
            experimentId={experimentId}
            tableName={column?.sourceTable?.tableName ?? tableName}
          />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={handleRemove}
          className="text-muted-foreground hover:bg-muted/50 hover:text-destructive h-full w-6 shrink-0 rounded-l-none border-l"
          aria-label={t("dataFilters.removeFilterOn", { name: columnLabel })}
        >
          <X className="h-3 w-3" />
        </Button>
      </div>
    );
  },
);
