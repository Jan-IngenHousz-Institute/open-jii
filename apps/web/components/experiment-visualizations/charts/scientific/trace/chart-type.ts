import { Activity } from "lucide-react";

import { makeDataSource } from "../../data/data-sources";
import type { ChartTypeDef } from "../../types";
import { TraceDataPanel, TraceStylePanel, traceDataShelves } from "./panels";
import { TraceRenderer } from "./renderer";

export const traceChartType: ChartTypeDef = {
  type: "trace",
  family: "scientific",
  labelKey: "workspace.charts.types.trace",
  descriptionKey: "workspace.charts.descriptions.trace",
  icon: Activity,
  plotlyTraceTypes: ["scattergl"],
  defaultConfig: () => ({ showLegend: false, showGrid: true, useWebGL: true }),
  defaultDataConfig: (tableName = "") => ({
    tableName,
    dataSources: [makeDataSource(tableName, "values"), makeDataSource(tableName, "times")],
  }),
  DataPanel: TraceDataPanel,
  StylePanel: TraceStylePanel,
  Renderer: TraceRenderer,
  dataShelves: traceDataShelves,
};
