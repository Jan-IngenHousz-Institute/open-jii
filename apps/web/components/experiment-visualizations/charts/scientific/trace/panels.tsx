"use client";

import { Clock, List } from "lucide-react";
import { useId } from "react";
import { useWatch } from "react-hook-form";
import { ColumnName } from "~/components/experiment-data/column-name";

import {
  filterColumnsForRole,
  isPairedTraceType,
} from "@repo/api/domains/experiment/visualizations/experiment-visualization-role-rules";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Label } from "@repo/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Separator } from "@repo/ui/components/separator";

import { DisplayOptionsSection } from "../../../workspace/style-sections/display-options-section";
import { firstDataSourceByRole, makeDataSource } from "../../data/data-sources";
import type { ChartPanelProps, ShelfDef } from "../../types";

const NO_TIMES = "__none__";

function TraceColumnShelf({ form, columns, role }: ChartPanelProps & { role: "values" | "times" }) {
  const { t } = useTranslation("experimentVisualizations");
  const id = useId();
  const sources = useWatch({ control: form.control, name: "dataConfig.dataSources" });
  const selected = firstDataSourceByRole(sources, role)?.source.columnName;
  const valueColumnName = firstDataSourceByRole(sources, "values")?.source.columnName;
  const valueColumn = columns.find((column) => column.name === valueColumnName);
  const isTimes = role === "times";
  const embeddedTimes =
    isTimes && valueColumn !== undefined && isPairedTraceType(valueColumn.type_text);
  const available = filterColumnsForRole(columns, "trace", role);
  const selectedValue = selected?.length ? selected : isTimes ? NO_TIMES : "";

  function selectColumn(value: string) {
    const columnName = isTimes && value === NO_TIMES ? "" : value;
    const column = available.find((item) => item.name === columnName);
    const clearTimes =
      role === "values" && column !== undefined && isPairedTraceType(column.type_text);
    const tableName = form.getValues("dataConfig.tableName");
    const current = form.getValues("dataConfig.dataSources");
    const existing = firstDataSourceByRole(current, role);
    const next = current.map((source, index) => {
      if (existing?.index === index) return { ...source, tableName, columnName };
      if (clearTimes && source.role === "times") return { ...source, columnName: "" };
      return source;
    });
    if (!existing && columnName) next.push({ ...makeDataSource(tableName, role), columnName });
    form.setValue("dataConfig.dataSources", next, { shouldDirty: true, shouldValidate: true });
  }

  return (
    <section className="space-y-2">
      <Label htmlFor={id} className="text-sm font-semibold">
        {t(isTimes ? "workspace.shelves.traceTimes" : "workspace.shelves.values")}
      </Label>
      <Select
        value={embeddedTimes ? "" : selectedValue}
        onValueChange={selectColumn}
        disabled={embeddedTimes}
      >
        <SelectTrigger id={id} aria-describedby={embeddedTimes ? `${id}-help` : undefined}>
          <SelectValue placeholder={t("workspace.shelves.selectColumn")} />
        </SelectTrigger>
        <SelectContent>
          {isTimes && (
            <SelectItem value={NO_TIMES}>{t("workspace.shelves.traceSample")}</SelectItem>
          )}
          {available.map((column) => (
            <SelectItem key={column.name} value={column.name}>
              <div className="flex min-w-0 items-center gap-2">
                <ColumnName column={column} />
                <Badge
                  variant="outline"
                  className="text-muted-foreground h-4 px-1.5 py-0 font-mono text-[10px] font-normal leading-none"
                >
                  {column.type_name}
                </Badge>
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {embeddedTimes && (
        <p id={`${id}-help`} className="text-muted-foreground text-xs">
          {t("workspace.shelves.traceEmbeddedTimes")}
        </p>
      )}
    </section>
  );
}

function TraceValuesShelf(props: ChartPanelProps) {
  return <TraceColumnShelf {...props} role="values" />;
}

function TraceTimesShelf(props: ChartPanelProps) {
  return <TraceColumnShelf {...props} role="times" />;
}

export function TraceDataPanel(props: ChartPanelProps) {
  return (
    <div className="space-y-6">
      <TraceValuesShelf {...props} />
      <Separator />
      <TraceTimesShelf {...props} />
    </div>
  );
}

export function TraceStylePanel({ form, flat }: ChartPanelProps) {
  return <DisplayOptionsSection form={form} hideLegend flat={flat} />;
}

export const traceDataShelves: ShelfDef[] = [
  {
    key: "values",
    labelKey: "workspace.shelves.values",
    icon: List,
    Component: TraceValuesShelf,
    summary: (form) =>
      firstDataSourceByRole(form.getValues("dataConfig.dataSources"), "values")?.source.columnName,
  },
  {
    key: "times",
    labelKey: "workspace.shelves.traceTimes",
    icon: Clock,
    Component: TraceTimesShelf,
    summary: (form) =>
      firstDataSourceByRole(form.getValues("dataConfig.dataSources"), "times")?.source.columnName,
  },
];
