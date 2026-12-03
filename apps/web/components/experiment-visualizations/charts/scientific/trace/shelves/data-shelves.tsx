"use client";

import { Clock, List } from "lucide-react";

import { firstDataSourceByRole } from "../../../data/data-sources";
import type { ChartPanelProps, ShelfDef } from "../../../types";
import { TraceColumnShelf } from "./trace-column-shelf";

function TraceValuesShelf(props: ChartPanelProps) {
  return <TraceColumnShelf {...props} role="values" />;
}

function TraceTimesShelf(props: ChartPanelProps) {
  return <TraceColumnShelf {...props} role="times" />;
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
