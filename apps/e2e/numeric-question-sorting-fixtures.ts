import type { Page } from "@playwright/test";
import { isDeepStrictEqual } from "node:util";

import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { mockLakehouse } from "./experiment-data-fixtures.ts";

export const numericSortExperimentName = "[E2E] Numeric question sorting";
export const numericSortFilters: ExperimentDataFilter[] = [
  { column: "id", operator: "greater_than", value: 0 },
];
export const numericSortColumns = [
  { name: "id", type_name: "BIGINT", type_text: "BIGINT" },
  { name: "value", type_name: "BIGINT", type_text: "BIGINT" },
  { name: "answer", type_name: "STRING", type_text: "STRING" },
  { name: "label", type_name: "STRING", type_text: "STRING" },
  { name: "sample", type_name: "STRING", type_text: "STRING" },
  {
    name: "sample_answer",
    type_name: "STRING",
    type_text: "STRING",
    renamedFrom: { name: "sample", source: "questions_data" },
  },
];
const answers = [
  "001",
  "1",
  ...Array.from({ length: 16 }, (_, i) => String(i + 2)),
  "100",
  "apple",
  "pear",
  "",
  " ",
  null,
];
const rows = answers.map((answer, i) => ({
  id: String(i + 1),
  value: String(i + 1),
  answer,
  label: `row-${String(i + 1).padStart(2, "0")}`,
  sample: `sample-${i + 1}`,
  sample_answer: answer,
}));
export const numericSortRowCount = rows.length;
// Fixed server responses test the UI requests and rendering.
const numericAscending = Array.from({ length: numericSortRowCount }, (_, i) => i + 1);
const numericDescending = [19, ...Array.from({ length: 18 }, (_, i) => 18 - i), 21, 20, 23, 22, 24];

/** The JSON body the data table posts to `/data/query`. */
export interface DataRequest {
  tableName: string;
  page: number;
  pageSize: number;
  orderBy: string;
  orderDirection: string;
  filters?: ExperimentDataFilter[];
}

export function dataRequest(
  page: number,
  orderBy: string,
  orderDirection: "ASC" | "DESC",
  pageSize = 10,
  filters?: ExperimentDataFilter[],
): DataRequest {
  return {
    tableName: "raw_data",
    page,
    pageSize,
    orderBy,
    orderDirection,
    ...(filters ? { filters } : {}),
  };
}

export function fixtureRows(request: DataRequest) {
  const numeric = request.orderBy === "answer" || request.orderBy === "sample_answer";
  const ids = numeric
    ? request.orderDirection === "ASC"
      ? numericAscending
      : numericDescending
    : request.orderDirection === "ASC"
      ? numericAscending
      : [...numericAscending].reverse();
  const start = (request.page - 1) * request.pageSize;
  return ids.slice(start, start + request.pageSize).map((id) => rows[id - 1]);
}

export interface RequestStep {
  request: DataRequest;
  waitForRelease?: Promise<void>;
}

/** Strict ordered route plan: no unexpected request can return a valid data page. */
export async function mockNumericQuestionSorting(
  page: Page,
  experimentId: string,
  steps: RequestStep[],
) {
  await mockLakehouse(page, experimentId, { withTable: true });
  const prefix = `/api/v1/experiments/${experimentId}`;
  const requests: unknown[] = [];
  const unexpected: unknown[] = [];
  const unexpectedRequest = {
    status: 400,
    json: { message: "Unexpected numeric-sort fixture request", sentinel: "UNEXPECTED_REQUEST" },
  };
  await page.route(
    (url) => url.pathname === `${prefix}/tables`,
    (route) =>
      route.fulfill({
        json: [
          {
            identifier: "raw_data",
            tableType: "static",
            displayName: "Synthetic measurements",
            totalRows: rows.length,
            latestRowAt: "2026-10-01T12:00:00.000Z",
            schemaRevision: "numeric-fixture",
            defaultSortColumn: "id",
          },
        ],
      }),
  );
  await page.route(
    (url) => url.pathname === `${prefix}/data/columns`,
    (route) => route.fulfill({ json: { columns: numericSortColumns } }),
  );
  // The table reads rows by POST, so a row read by GET is a stray request.
  await page.route(
    (url) => url.pathname === `${prefix}/data`,
    (route) => {
      unexpected.push(Object.fromEntries(new URL(route.request().url()).searchParams));
      return route.fulfill(unexpectedRequest);
    },
  );
  await page.route(
    (url) => url.pathname === `${prefix}/data/query`,
    async (route) => {
      const actual: unknown = route.request().postDataJSON();
      const expected = steps.at(requests.length);
      requests.push(actual);
      if (
        route.request().method() !== "POST" ||
        !expected ||
        !isDeepStrictEqual(actual, expected.request)
      ) {
        unexpected.push(actual);
        return route.fulfill(unexpectedRequest);
      }
      await expected.waitForRelease;
      return route.fulfill({
        json: [
          {
            name: "raw_data",
            catalog_name: "synthetic",
            schema_name: "synthetic",
            data: {
              columns: numericSortColumns,
              rows: fixtureRows(expected.request),
              totalRows: rows.length,
              truncated: false,
            },
            page: expected.request.page,
            pageSize: expected.request.pageSize,
            totalPages: Math.ceil(rows.length / expected.request.pageSize),
            totalRows: rows.length,
          },
        ],
      });
    },
  );
  return { requests, unexpected };
}
