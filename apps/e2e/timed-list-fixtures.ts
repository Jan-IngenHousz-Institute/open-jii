import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

import {
  zExperimentDashboard,
  zExperimentDashboardList,
} from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import { DATA_QUERY_MAX_LIMIT } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  zExperimentVisualization,
  zExperimentVisualizationList,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { CreateExperimentVisualizationBody } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { assertSafeFixtureDatabase, findSeedExperiment, locale } from "./helpers.ts";

export const TIMED_TABLE = "timed_list_qa";
export const REFERENCE_TABLE = "timed_reference_qa";
export const CAP_TABLE = "timed_cap_qa";
const api = process.env.E2E_API_URL ?? "http://localhost:3020";

export async function timedListStore(query: string, rows?: unknown[]) {
  const url = new URL(process.env.E2E_STORE_URL ?? "http://127.0.0.1:8128");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw new Error("QA data requires a loopback serving store");
  url.searchParams.set("database", "store");
  url.searchParams.set("query", query);
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${process.env.E2E_STORE_USER ?? "openjii_admin"}:${process.env.E2E_STORE_PASSWORD ?? "local"}`).toString("base64")}`,
    },
    body: rows?.map((row) => JSON.stringify(row)).join("\n"),
  });
  if (!response.ok) throw new Error(`QA store: ${await response.text()}`);
}

/** Writes only the three named QA tables of the seeded experiment in a disposable local stack. */
export async function seedTimedListReadings() {
  assertSafeFixtureDatabase();
  const experiment = await findSeedExperiment();
  const tables = [TIMED_TABLE, REFERENCE_TABLE, CAP_TABLE];
  const names = tables.map((table) => `'${table}'`).join(",");
  await timedListStore(
    `ALTER TABLE macro_results DELETE WHERE experiment_id = '${experiment.id}' AND macro_id IN (${names}) SETTINGS mutations_sync=1`,
  );
  await timedListStore(
    `ALTER TABLE payload_schemas DELETE WHERE experiment_id = '${experiment.id}' AND identifier IN (${names}) SETTINGS mutations_sync=1`,
  );
  const common = {
    processed_timestamp: new Date().toISOString().replace("T", " ").replace("Z", ""),
    experiment_id: experiment.id,
    workbook_version_id: "timed-list-qa",
    annotations: [],
    _commit_version: Date.now(),
    _commit_timestamp: "2027-01-01 00:00:00",
  };
  const rows = ["A", "B"].flatMap((cohort, group) =>
    [10, 20, 30].map((time, index) => {
      const offset = group * 7;
      return {
        ...common,
        id: group * 10 + index + 1,
        raw_id: group * 10 + index + 1,
        timestamp: `2027-01-01 00:00:${time}`,
        device_name: cohort,
        macro_id: TIMED_TABLE,
        macro_name: "Timed sensor readings",
        questions_data: { cohort },
        macro_output: {
          row_time: time,
          baseline: 24 + index * 3 + offset,
          burst: [-1, 0, 1].map((delta) => ({
            t: time + delta,
            v: 12 + index * 4 + delta + offset,
          })),
          other: [
            { t: time + 0.5, v: 8 + index * 3 + offset },
            { t: time + 1.5, v: 10 + index * 3 + offset },
          ],
          plain: [1, 2, 3],
        },
      };
    }),
  );
  const reference = ["A", "B"].map((cohort, index) => ({
    ...common,
    id: 100 + index,
    raw_id: 100 + index,
    timestamp: "2027-01-01 00:00:01",
    device_name: cohort,
    macro_id: REFERENCE_TABLE,
    macro_name: "Reference sensor",
    questions_data: { cohort },
    macro_output: { reference: 34 + index * 4 },
  }));
  const cap = [
    {
      ...common,
      id: 200,
      raw_id: 200,
      timestamp: "2027-01-01 00:00:00",
      device_name: "A",
      macro_id: CAP_TABLE,
      macro_name: "Timed list cap check",
      questions_data: {},
      macro_output: {
        burst: Array.from({ length: DATA_QUERY_MAX_LIMIT + 1 }, (_, index) => ({
          t: index,
          v: 20 + Math.sin(index / 100),
        })),
      },
    },
  ];
  await timedListStore(
    "INSERT INTO macro_results FORMAT JSONEachRow",
    [...rows, ...reference, ...cap].map((row) => ({
      ...row,
      macro_output_text: JSON.stringify(row.macro_output),
    })),
  );
  const schemas = [
    [
      TIMED_TABLE,
      "OBJECT<row_time: DOUBLE, baseline: DOUBLE, burst: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>, other: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>, plain: ARRAY<DOUBLE>>",
    ],
    [REFERENCE_TABLE, "OBJECT<reference: DOUBLE>"],
    [CAP_TABLE, "OBJECT<burst: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>>"],
  ];
  await timedListStore(
    "INSERT INTO payload_schemas FORMAT JSONEachRow",
    schemas.flatMap(([identifier, schema]) => [
      {
        experiment_id: experiment.id,
        table_type: "macro",
        identifier,
        payload: "macro_output",
        schema,
        _commit_version: Date.now(),
      },
      {
        experiment_id: experiment.id,
        table_type: "macro",
        identifier,
        payload: "questions_data",
        schema: "OBJECT<cohort: STRING>",
        _commit_version: Date.now(),
      },
    ]),
  );
  return experiment;
}

export async function openTimedListChart(
  page: Page,
  type: "line" | "scatter",
  { cap = false, filtered = false, legacy = false, timedOnly = false } = {},
) {
  const experiment = await findSeedExperiment();
  const table = cap ? CAP_TABLE : TIMED_TABLE;
  const name = timedOnly
    ? "Timed readings without X"
    : cap
      ? "Timed list read limit"
      : legacy
        ? "Legacy scalar readings"
        : `Timed readings ${type}${filtered ? " cohort A" : ""}`;
  const endpoint = `${api}/api/v1/experiments/${experiment.id}/visualizations`;
  const body: CreateExperimentVisualizationBody = {
    name,
    description: "Synthetic sensor bursts and reference readings for OJD-2758 QA",
    chartFamily: "basic",
    chartType: type,
    config: {
      xAxisTitle: cap ? "Sample time" : "Time (s)",
      yAxisTitle: "Reading",
      xAxisType: "linear",
      yAxisType: "linear",
      showLegend: true,
      showGrid: true,
      mode: type === "line" ? "lines+markers" : "markers",
      color: ["#2563eb", "#16a34a", "#9333ea", "#f97316"],
    },
    dataConfig: {
      tableName: table,
      ...(cap
        ? {}
        : {
            join: {
              tableName: REFERENCE_TABLE,
              matchColumn: "device_name",
              primaryTimeColumn: "timestamp",
              secondaryTimeColumn: "timestamp",
              toleranceMinutes: 5,
            },
          }),
      dataSources: cap
        ? [
            {
              tableName: table,
              columnName: "burst",
              role: "y",
              timedList: true,
              alias: "Sensor burst",
            },
          ]
        : [
            { tableName: table, columnName: "row_time", role: "x" },
            {
              tableName: table,
              columnName: "burst",
              role: "y",
              timedList: true,
              alias: "Sensor burst",
            },
            { tableName: table, columnName: "baseline", role: "y", alias: "Row baseline" },
            {
              tableName: table,
              columnName: "second__reference",
              role: "y",
              alias: "Reference sensor",
            },
            {
              tableName: table,
              columnName: "other",
              role: "y",
              timedList: true,
              alias: "Second burst",
            },
          ],
      filters: filtered ? [{ column: "cohort", operator: "equals", value: "A" }] : undefined,
    },
  };
  if (timedOnly)
    body.dataConfig.dataSources = body.dataConfig.dataSources.filter(
      (source) => source.columnName === "burst",
    );
  if (legacy)
    body.dataConfig.dataSources = body.dataConfig.dataSources.filter((source) => !source.timedList);
  const listed = await page.request.get(endpoint);
  expect(listed.ok()).toBe(true);
  const existing = zExperimentVisualizationList
    .parse(await listed.json())
    .find((chart) => chart.name === name);
  const saved = existing
    ? await page.request.patch(`${endpoint}/${existing.id}`, { data: body })
    : await page.request.post(endpoint, { data: body });
  expect(saved.ok(), await saved.text()).toBe(true);
  const chart = zExperimentVisualization.parse(await saved.json());
  const route = `/platform/experiments/${experiment.id}/analysis/visualizations/${chart.id}`;
  await page.goto(`${process.env.E2E_BASE_URL ?? "http://localhost:3000"}/${locale}${route}`);
  await expect(page.locator(".js-plotly-plot").first()).toBeVisible({ timeout: 60_000 });
  return { experiment, chart, route };
}

export async function plottedSeries(page: Page) {
  return page
    .locator(".js-plotly-plot")
    .first()
    .evaluate((element) => {
      const plot = element as HTMLElement & {
        data?: { name: string; x: (number | string)[]; y: (number | string)[] }[];
      };
      return (plot.data ?? []).map(({ name, x, y }) => ({
        name,
        x: Array.from(x).map(Number),
        y: Array.from(y).map(Number),
      }));
    });
}

export async function openTimedListDashboard(page: Page) {
  const { experiment, chart } = await openTimedListChart(page, "line");
  const endpoint = `${api}/api/v1/experiments/${experiment.id}/dashboards`;
  const name = "Timed readings by cohort";
  const listed = await page.request.get(endpoint);
  expect(listed.ok()).toBe(true);
  const existing = zExperimentDashboardList
    .parse(await listed.json())
    .find((dashboard) => dashboard.name === name);
  const body = {
    name,
    layout: { columns: 12, rowHeight: 80, gap: 16 },
    widgets: [
      {
        id: randomUUID(),
        type: "filter",
        layout: { col: 0, row: 0, colSpan: 3, rowSpan: 2 },
        config: {
          tableName: TIMED_TABLE,
          column: "cohort",
          operator: "equals",
          defaultValue: "A",
          title: "Cohort",
        },
      },
      {
        id: randomUUID(),
        type: "visualization",
        layout: { col: 0, row: 2, colSpan: 12, rowSpan: 6 },
        config: { visualizationId: chart.id, showTitle: true, showDescription: false },
      },
    ],
  };
  const saved = existing
    ? await page.request.patch(`${endpoint}/${existing.id}`, { data: body })
    : await page.request.post(endpoint, { data: body });
  expect(saved.ok(), await saved.text()).toBe(true);
  const dashboard = zExperimentDashboard.parse(await saved.json());
  await page.goto(
    `${process.env.E2E_BASE_URL ?? "http://localhost:3000"}/${locale}/platform/experiments/${experiment.id}/dashboards/${dashboard.id}`,
  );
  await expect(page.locator(".js-plotly-plot").first()).toBeVisible({ timeout: 60_000 });
  return dashboard;
}
