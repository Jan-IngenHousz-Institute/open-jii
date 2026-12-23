import type { ExperimentTimedLists } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentDataSourceConfig,
  ExperimentRole,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import type { ChartFormDataConfig } from "../chart-config";

export interface IndexedDataSource {
  source: ExperimentDataSourceConfig;
  index: number;
}

export function dataSourcesByRole(
  sources: ChartFormDataConfig["dataSources"],
  role: ExperimentRole,
): IndexedDataSource[] {
  return sources
    .map((source, index) => ({ source, index }))
    .filter(({ source }) => source.role === role);
}

export function firstDataSourceByRole(
  sources: ChartFormDataConfig["dataSources"],
  role: ExperimentRole,
): IndexedDataSource | undefined {
  return dataSourcesByRole(sources, role)[0];
}

/** The columns a chart reads: every source's column and error column, deduplicated, drafts dropped. */
export function readColumnsOf(sources: ChartFormDataConfig["dataSources"]): string[] {
  return Array.from(
    new Set(
      sources
        .flatMap((source) => [source.columnName, source.errorColumn])
        .filter((name): name is string => typeof name === "string" && name.length > 0),
    ),
  );
}

export function makeDataSource(
  tableName: string,
  role: ExperimentRole,
): ExperimentDataSourceConfig {
  return { tableName, columnName: "", role, alias: "" };
}

export function timedListsOf(
  sources: ExperimentDataSourceConfig[],
): ExperimentTimedLists | undefined {
  const configured = sources.filter((source) => source.role === "y" && source.columnName);
  const columns = [
    ...new Set(configured.filter((source) => source.timedList).map((source) => source.columnName)),
  ];
  return columns.length > 0
    ? { columns, includeRows: configured.some((source) => !source.timedList) }
    : undefined;
}
