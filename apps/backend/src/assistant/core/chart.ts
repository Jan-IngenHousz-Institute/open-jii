import { BadRequestException } from "@nestjs/common";
import { z } from "zod";

import { zAssistantChartPart } from "@repo/api/domains/assistant/assistant.schema";
import type { AssistantChartPart } from "@repo/api/domains/assistant/assistant.schema";
import { aggregationOutputName } from "@repo/api/domains/experiment/data/aggregation-output";
import { MAX_MEASUREMENT_ROWS } from "@repo/api/domains/experiment/data/bounded-measurements.schema";
import {
  DATA_QUERY_MAX_LIMIT,
  zExperimentDataTable,
  zExperimentGroupByItem,
  zExperimentTableNameInput,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { holdsUnstorableText } from "@repo/api/domains/experiment/metadata/experiment-metadata.schema";
import {
  chartBucketColumnsOf,
  xScaleOf,
} from "@repo/api/domains/experiment/visualizations/chart-buckets";
import {
  chartDataRequest,
  chartReadOf,
  compactAggregation,
  lacksRunningOrder,
  materializeFunctions,
  rowKeyForSource,
} from "@repo/api/domains/experiment/visualizations/chart-data-request";
import { aliasForCorrelationPair } from "@repo/api/domains/experiment/visualizations/correlation-pairs";
import {
  CHART_TYPE_ROLE_CONTRACTS,
  drawsRawRows,
  filterColumnsForRole,
  getRoleContract,
  validateDataConfig,
} from "@repo/api/domains/experiment/visualizations/experiment-visualization-role-rules";
import {
  zExperimentChartDataConfig,
  zExperimentChartType,
  zExperimentDataSourceConfig,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

type Chart = AssistantChartPart["chart"];
type Found = z.infer<typeof zFoundRows>;

/** The result of the read below: one table, with its rows. */
export const zFoundRows = z
  .tuple([zExperimentDataTable.required({ data: true })])
  .transform(([table]) => table);

const { column, timeBucket } = zExperimentGroupByItem.shape;
const zData = zExperimentChartDataConfig.safeExtend({
  tableName: zExperimentTableNameInput,
  dataSources: z
    .array(
      zExperimentDataSourceConfig.extend({
        tableName: zExperimentTableNameInput,
        columnName: z.string().min(1),
      }),
    )
    .min(1),
  // The functions follow from the sources, as they do in the editor.
  aggregation: z
    .object({ groupBy: z.array(z.strictObject({ column, timeBucket })).min(1) })
    .optional(),
});

/** What the model sends, and the chart as the editor would save it. */
export const zChartInput = z
  .strictObject({
    experimentId: zAssistantChartPart.shape.experimentId,
    chart: zAssistantChartPart.shape.chart.safeExtend({ dataConfig: zData }),
  })
  .refine((input) => !holdsUnstorableText(input), "The chart holds text that cannot be stored.")
  .transform(({ experimentId, chart }) => {
    const { dataSources, aggregation } = chart.dataConfig;
    const groupBy = aggregation?.groupBy;
    const functions = materializeFunctions(dataSources, new Set(groupBy?.map((g) => g.column)));
    const dataConfig: Chart["dataConfig"] = {
      ...chart.dataConfig,
      aggregation: compactAggregation({ groupBy, functions }),
    };
    return { experimentId, chart: { ...chart, dataConfig } };
  })
  .superRefine(({ chart }, ctx) => {
    for (const message of settingProblems(chart)) {
      ctx.addIssue({ code: "custom", path: ["chart", "dataConfig"], message });
    }
  });

const ROLES = Object.entries(CHART_TYPE_ROLE_CONTRACTS)
  .map(([type, roles]) => {
    const names = Object.entries(roles).map(([role, { required, cardinality, atLeast }]) => {
      const count = atLeast ? ` (${atLeast} or more)` : cardinality === "many" ? " (or more)" : "";
      return `${role}${required ? "" : "?"}${count}`;
    });
    return `${type}: ${names.join(", ")}`;
  })
  .join("; ");

const RAW_ROW_CHARTS = zExperimentChartType.options.filter(
  (type) => getRoleContract(type) && drawsRawRows(type),
);

export const CHART_DESCRIPTION = `Draws a chart of one experiment table in the answer and returns the rows it draws, when you can read all of them. Nothing is saved.
Each entry of \`dataSources\` gives one column of the table a role. The roles of each chart type, with ? for one that can be left out: ${ROLES}.
- For a chart of averages, counts or other summaries, set \`aggregate\` on the source with the values and put the column of the axis or the labels in \`aggregation.groupBy\`, with \`timeBucket\` for a time. Columns with the role color or facet are grouped by themselves.
- These work out their own statistics or shapes from every row, so give them no \`aggregate\` and no \`aggregation\`: ${RAW_ROW_CHARTS.join(", ")}.
- In \`config\` set the titles of the axes, with the unit when the data or the protocol gives it.
- \`name\` is the title above the chart.`;

/** Throws with what the model has to correct. */
export function chartFrom(input: unknown) {
  const parsed = zChartInput.safeParse(input);
  if (!parsed.success) throw new BadRequestException(z.prettifyError(parsed.error));
  return parsed.data;
}

/** The read that the chart makes, as the operation that gives the model a part of its rows. */
export function chartQuery(experimentId: string, chart: Chart) {
  const request = chartDataRequest(chartReadOf(chart));
  if (!request) throw new BadRequestException("The chart needs a table and a column.");
  const { aggregation, ...rows } = request;
  const body = aggregation
    ? { ...rows, aggregation, limit: MAX_MEASUREMENT_ROWS }
    : { ...rows, page: 1, pageSize: MAX_MEASUREMENT_ROWS };
  return {
    name: "experiments.queryExperimentData",
    input: { params: { id: experimentId }, body },
  };
}

/** Whether these are all the rows the chart draws. */
export function holdsEveryRow({ data, page, totalPages }: Found): boolean {
  return !data.truncated && page >= totalPages;
}

/** What is wrong with the settings, whatever the rows are. */
function settingProblems(chart: Chart): string[] {
  const { chartType, dataConfig } = chart;
  const roles = validateDataConfig(chartType, dataConfig);
  if (!roles.ok) return roles.issues.map(({ message }) => message);
  if (chartType === "correlation-matrix") return [];
  if (chartType === "pie" && !dataConfig.dataSources.some(({ role }) => role === "values")) {
    return ["A pie needs a source with the role values, with an aggregate such as count."];
  }

  const read = chartReadOf(chart);
  if (lacksRunningOrder(read)) return ["cumsum needs a source with the role x to run along."];
  const request = chartDataRequest(read);
  const { groupBy = [], functions = [] } = request?.aggregation ?? {};
  const names = new Set([
    ...[...groupBy, ...functions].map(aggregationOutputName),
    ...(request?.columns === undefined ? [] : read.columns),
  ]);
  return drawnSources(chart).flatMap(({ columnName, role, aggregate, errorColumn, keys }) => {
    if (!keys.some((key) => names.has(key))) {
      return aggregate
        ? `The role ${role} cannot take the ${aggregate} of ${columnName}, which is in aggregation.groupBy. Use another column.`
        : `The grouped rows do not hold ${columnName} for the role ${role}. Give this source an aggregate, or add its column to aggregation.groupBy.`;
    }
    return errorColumn && !names.has(errorColumn)
      ? `The grouped rows do not hold the error column ${errorColumn}. Leave out errorColumn, or draw the rows without groups and aggregates.`
      : [];
  });
}

/** Why the chart would be empty or show only a part of its rows, or null when neither is so. */
export function chartProblem(chart: Chart, found: Found): string | null {
  const { rows, columns } = found.data;
  if (rows.length === 0) return "No rows match, so there is nothing to draw. Check the filters.";
  if (found.totalRows > DATA_QUERY_MAX_LIMIT && !drawsWholeRange(chart, found)) {
    return `This chart would draw ${found.totalRows} rows. It can draw ${DATA_QUERY_MAX_LIMIT} at most, so it would show only a part and mislead. Use a filter, such as one week or one plot, or a line or bar chart of averages per group or per \`timeBucket\`.`;
  }

  const { chartType } = chart;
  const contract = getRoleContract(chartType);
  const sources = drawnSources(chart);
  const hasAllRows = holdsEveryRow(found);
  const holds = (row: (typeof rows)[number], { keys }: (typeof sources)[number]) =>
    keys.some((key) => (row[key] ?? null) !== null);

  for (const source of sources) {
    const { columnName, role, aggregate, keys } = source;
    const read = columns.filter(({ name }) => keys.includes(name));
    if (filterColumnsForRole(read, chartType, role, aggregate).length === 0) {
      return `${columnName} is of type ${read[0]?.type_text}, which the role ${role} of a ${chartType} cannot draw.`;
    }
    if (hasAllRows && !rows.some((row) => holds(row, source))) {
      return chartType === "correlation-matrix"
        ? `${columnName} has no correlation with the other columns. Use columns with numbers that differ between rows.`
        : `${columnName} holds no value in any of these rows.`;
    }
  }

  // The rows that are not here may have the values.
  if (!hasAllRows) return null;

  // One mark takes a value from each of the single roles and from one source of a role with many.
  const placing = sources.filter(({ role }) => role !== "color" && role !== "facet");
  const [many, single] = [true, false].map((isMany) =>
    placing.filter(({ role }) => (contract?.[role]?.cardinality === "many") === isMany),
  );
  const canDraw = rows.some(
    (row) =>
      single.every((source) => holds(row, source)) &&
      (many.length === 0 || many.some((source) => holds(row, source))),
  );
  if (canDraw) return null;
  const named = placing.map(({ columnName }) => columnName).join(", ");
  return `None of the ${rows.length} rows has a value in ${named} at the same time, so there is nothing to draw. Use other columns, or a filter that leaves out the rows without them.`;
}

/** Whether the panel draws a long series from the lowest and highest value of every bucket. */
function drawsWholeRange(chart: Chart, { data: { columns, rows } }: Found): boolean {
  const xColumn = chartBucketColumnsOf(chart)?.xColumn;
  const type = columns.find(({ name }) => name === xColumn)?.type_text;
  return xScaleOf(type, rows, xColumn) !== undefined;
}

/** The sources of a chart, each with the names its values have in the rows. */
function drawnSources({ chartType, dataConfig: { dataSources, aggregation } }: Chart) {
  const grouped = new Map(
    aggregation?.groupBy?.map((key) => [key.column, aggregationOutputName(key)]),
  );
  return dataSources.map((source, index) => {
    const { columnName, aggregate } = source;
    if (chartType === "correlation-matrix") {
      const others = dataSources.filter((other) => other.columnName !== columnName);
      const keys = others.map((other) => aliasForCorrelationPair(columnName, other.columnName));
      return { ...source, keys };
    }
    const key = aggregate
      ? rowKeyForSource(source, index)
      : (grouped.get(columnName) ?? columnName);
    return { ...source, keys: [key] };
  });
}
