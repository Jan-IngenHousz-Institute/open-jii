import { z } from "zod";

import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zExperimentData,
  zExperimentDataQuery,
  zExperimentDataReadBody,
  zExperimentDataTable,
  zExperimentDistinctValuesResponse,
  zExperimentTableColumnsQuery,
  zExperimentTableColumnsResponse,
} from "./experiment-data.schema.ts";

export const MAX_MEASUREMENT_ROWS = 100;
export const MAX_MEASUREMENT_PAGE = Math.floor(Number.MAX_SAFE_INTEGER / MAX_MEASUREMENT_ROWS);
const count = z.number().int().positive().max(MAX_MEASUREMENT_ROWS);
const { tableName, join } = zExperimentDataReadBody.shape;

export const zMeasurementQueryInput = zExperimentDataReadBody
  .extend({
    id: zExperimentIdPathParam.shape.id,
    columns: z
      .string()
      .min(1)
      .regex(/^\s*[^,\s][^,]*(?:,\s*[^,\s][^,]*)*$/)
      .optional()
      .describe(
        "Comma-separated names of listed columns. Omit for all columns. Use read_experiment_rows for names containing commas or surrounding spaces.",
      ),
    orderBy: z
      .string()
      .min(1)
      .regex(/\S/)
      .optional()
      .describe("Sort by a listed column or aggregate output name. Omit for the default order."),
    page: z.number().int().positive().max(MAX_MEASUREMENT_PAGE).optional(),
    pageSize: count
      .describe("For rows, send page and pageSize together. At most 100 rows.")
      .optional(),
    limit: count
      .describe("Required for aggregation. Omit page and pageSize. At most 100 groups.")
      .optional(),
  })
  .strict()
  .refine(
    ({ aggregation, page, pageSize, limit }) =>
      aggregation
        ? limit !== undefined && page === undefined && pageSize === undefined
        : page !== undefined && pageSize !== undefined && limit === undefined,
    "Send page and pageSize for rows or limit alone for aggregation.",
  );

const { id, page, pageSize, limit, aggregation, ...fields } = zMeasurementQueryInput.shape;
export const zMeasurementColumnsInput = z.strictObject({ id, tableName, join });
export const zMeasurementDistinctInput = z.strictObject({
  id,
  tableName,
  column: z.string().min(1),
  offset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("Only device labels accept nonzero offsets."),
  limit: count.optional().describe("At most 100 values, default 100."),
});

// Preserve both Data tab wire formats, then apply identical bounds and table checks.
const rows = { page: page.unwrap(), pageSize: pageSize.unwrap() };
const chart = {
  aggregation: aggregation
    .unwrap()
    .describe(
      "Aggregation object with groupBy or functions. Send limit instead of page and pageSize.",
    ),
  limit: limit.unwrap(),
};
const query = zExperimentDataQuery.shape;
const flat = { id, ...fields, filters: query.filters, join: query.join };
export const zMeasurementGetInput = z.union([
  z.strictObject({ ...flat, ...rows }),
  z.strictObject({
    ...flat,
    ...chart,
    aggregation: query.aggregation
      .unwrap()
      .describe(
        "JSON string encoding an aggregation object with groupBy or functions. Send limit instead of page and pageSize.",
      ),
  }),
]);
export const zMeasurementPostInput = z
  .strictObject({
    params: z.strictObject({ id }),
    body: z.union([
      z.strictObject({ ...fields, ...rows }),
      z.strictObject({ ...fields, ...chart }),
    ]),
  })
  .transform(({ params, body }) => ({ ...params, ...body }));
export const zMeasurementColumnsQueryInput = z.strictObject({
  ...zMeasurementColumnsInput.shape,
  join: zExperimentTableColumnsQuery.shape.join,
});

export const zMeasurementPageInfo = z.object({
  totalsSource: z
    .enum(["tableMetadata", "separateQuery"])
    .describe(
      "Advisory totalRows and totalPages come from possibly cached table metadata or a separate count. Neither shares a snapshot with this page.",
    ),
  nextPage: z
    .number()
    .int()
    .positive()
    .max(MAX_MEASUREMENT_PAGE)
    .nullable()
    .describe(
      "After a full page, repeat the same query with this page number. It may return no rows. Stop at null.",
    ),
});

// Project only native data fields. Table paths and transport metadata stay on the server.
export const zMeasurementQueryOutput = zExperimentDataTable
  .pick({
    name: true,
    page: true,
    pageSize: true,
    totalRows: true,
    totalPages: true,
    latestRowAt: true,
    filterEvaluatedAt: true,
  })
  .extend({
    ...zMeasurementPageInfo.partial().shape,
    data: zExperimentData.extend({
      truncated: z
        .boolean()
        .describe("For aggregates, true if the result was clipped. For rows, follow nextPage."),
      rows: z.array(z.record(z.string(), z.string().nullable())).max(MAX_MEASUREMENT_ROWS),
    }),
  });
export const zMeasurementColumnsOutput = zExperimentTableColumnsResponse;
export const zMeasurementDistinctOutput = zExperimentDistinctValuesResponse.extend({
  values: zExperimentDistinctValuesResponse.shape.values.max(MAX_MEASUREMENT_ROWS),
});
