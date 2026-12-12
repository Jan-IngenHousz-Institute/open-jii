import { z } from "zod";

import {
  zExperimentDataColumn,
  zExperimentDataReadBody,
  zExperimentDataTable,
  zExperimentTableMetadata,
  zExperimentTableNameInput,
} from "./experiment-data.schema.ts";

const MAX_ROWS = 100;
const pageSize = zExperimentDataReadBody.shape.pageSize.unwrap().max(MAX_ROWS);
const columns = z.array(
  zExperimentDataColumn.pick({ name: true, type_name: true, type_text: true }),
);

// CanAccess checks the ID and gives the same refusal as the Data tab.
export const zListExperimentTablesToolInput = z.strictObject({
  id: z.string().describe("Experiment ID").meta({ format: "uuid" }),
});

export const zListExperimentTablesToolOutput = z.object({
  tables: z.array(
    zExperimentTableMetadata
      .pick({ identifier: true, displayName: true, totalRows: true })
      .extend({ columns }),
  ),
});

export const zReadExperimentRowsToolInput = zListExperimentTablesToolInput.extend({
  tableName: zExperimentTableNameInput.describe("Table identifier from list_experiment_tables"),
  page: zExperimentDataReadBody.shape.page
    .unwrap()
    .max(Math.floor(Number.MAX_SAFE_INTEGER / MAX_ROWS))
    .default(1)
    .describe("Page number, starting at 1"),
  pageSize: pageSize.default(MAX_ROWS).describe("Rows per page, at most 100"),
  columns: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .regex(/^[^,]+$/),
    )
    .min(1)
    .optional()
    .describe("Return only these listed columns"),
  filters: zExperimentDataReadBody.shape.filters,
});

export const zReadExperimentRowsToolOutput = zExperimentDataTable
  .pick({ page: true, totalRows: true, totalPages: true, filterEvaluatedAt: true })
  .extend({
    pageSize,
    columns,
    rows: z.array(z.record(z.string(), z.string().nullable())).max(MAX_ROWS),
    nextPage: z
      .number()
      .int()
      .positive()
      .nullable()
      .describe("Repeat this request with page set to nextPage until it is null"),
  });
