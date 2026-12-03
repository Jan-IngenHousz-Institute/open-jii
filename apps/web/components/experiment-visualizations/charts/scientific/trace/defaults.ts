import type { ChartFormConfig, ChartFormDataConfig } from "../../chart-config";
import { makeDataSource } from "../../data/data-sources";

export function traceDefaultConfig(): ChartFormConfig {
  return { showLegend: false, showGrid: true, useWebGL: true };
}

export function traceDefaultDataConfig(tableName = ""): ChartFormDataConfig {
  return {
    tableName,
    dataSources: [makeDataSource(tableName, "values"), makeDataSource(tableName, "times")],
  };
}
