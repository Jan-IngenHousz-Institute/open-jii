import { Activity } from "lucide-react";

import type { ChartTypeDef } from "../../types";
import { traceDefaultConfig, traceDefaultDataConfig } from "./defaults";
import { TraceDataPanel } from "./panels/data-panel";
import { TraceStylePanel } from "./panels/style-panel";
import { TraceRenderer } from "./renderer";
import { traceDataShelves } from "./shelves/data-shelves";

export const traceChartType: ChartTypeDef = {
  type: "trace",
  family: "scientific",
  labelKey: "workspace.charts.types.trace",
  descriptionKey: "workspace.charts.descriptions.trace",
  icon: Activity,
  plotlyTraceTypes: ["scattergl"],
  defaultConfig: traceDefaultConfig,
  defaultDataConfig: traceDefaultDataConfig,
  DataPanel: TraceDataPanel,
  StylePanel: TraceStylePanel,
  Renderer: TraceRenderer,
  dataShelves: traceDataShelves,
};
