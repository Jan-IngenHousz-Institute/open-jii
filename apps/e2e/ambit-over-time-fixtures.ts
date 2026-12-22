import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import {
  zExperimentVisualization,
  zExperimentVisualizationList,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { CreateExperimentVisualizationBody } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { assertSafeFixtureDatabase, findSeedExperiment, locale } from "./helpers.ts";
import { timedListStore } from "./timed-list-fixtures.ts";

const start = Date.UTC(2025, 10, 27);
const minutesPerDay = 1440;
const sensors = ["QA01", "QA02", "QA03"];
const devices = ["Ambyte-01", "Ambyte-02"];
const absolute = "ambit_trace_qa";
const relative = "ambit_trace_rel_qa";
const air = "ambyte_air_qa";
const list = "ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>";
const traceSchema = `OBJECT<device_output: STRING, measure: STRING, normalised: BOOLEAN, analysis_method: STRING, fs: DOUBLE, fm_prime: DOUBLE, phi2: DOUBLE, leaf_temp_c: DOUBLE, par: DOUBLE, ref_counts: DOUBLE, trace: ${list}, ref_trace: ${list}>`;
const schemas = {
  [absolute]: traceSchema,
  [relative]: traceSchema,
  [air]: "OBJECT<heartbeat_time_utc: TIMESTAMP, air_temp_c: DOUBLE, humidity: DOUBLE>",
};
const round = (n: number) => Number(n.toFixed(4));
const timestamp = (t: number) => new Date(t).toISOString().slice(0, 19).replace("T", " ");

function flashSample(index: number) {
  if (index < 40) return { elapsed: index * 100, gain: 0 };
  if (index < 140)
    return { elapsed: 4000 + (index - 40) * 10, gain: 1 - Math.exp(-(index - 40) / 12) };
  return { elapsed: 5000 + (index - 140) * 100, gain: Math.exp(-(index - 140) / 7) };
}

function readings(origin: number, sensor: number, light: number, flash: boolean) {
  const fs = round(215 + sensor * 85 + 95 * light);
  const phi2 = round(0.79 - light * 0.39 - sensor * 0.04);
  const peak = round(fs / (1 - phi2));
  const reference = Math.round(2200 + sensor * 110 + 270 * light);
  const trace = Array.from({ length: flash ? 180 : 45 }, (_, i) => {
    const { elapsed, gain } = flash ? flashSample(i) : { elapsed: i * 850, gain: 0 };
    return { t: origin + elapsed, v: round(fs + (peak - fs) * gain + 4 * Math.sin(i / 4)) };
  });
  return {
    device_output: sensors[sensor],
    measure: flash ? "flash" : "steady",
    normalised: false,
    analysis_method: flash ? "pulse" : "baseline",
    fs,
    fm_prime: peak,
    phi2,
    leaf_temp_c: round(16 + sensor + 13 * light),
    par: round(1350 * light),
    ref_counts: reference,
    trace,
    ref_trace: trace.map(({ t }, i) => ({ t, v: round(reference + 6 * Math.cos(i / 3)) })),
  };
}

export async function seedAmbitReadings() {
  assertSafeFixtureDatabase();
  if (!process.env.E2E_STORE_URL) throw new Error("Set E2E_STORE_URL for the disposable QA store");
  const experiment = await findSeedExperiment();
  const names = Object.keys(schemas)
    .map((name) => `'${name}'`)
    .join(",");
  for (const [table, column] of [
    ["macro_results", "macro_id"],
    ["payload_schemas", "identifier"],
  ]) {
    await timedListStore(
      `ALTER TABLE ${table} DELETE WHERE experiment_id = '${experiment.id}' AND ${column} IN (${names}) SETTINGS mutations_sync=1`,
    );
  }
  const common = { experiment_id: experiment.id, _commit_version: start };
  // ClickHouse remembers identical blocks even after DELETE.
  await timedListStore(
    "INSERT INTO payload_schemas SETTINGS insert_deduplicate=0 FORMAT JSONEachRow",
    Object.entries(schemas).map(([identifier, schema]) => ({
      ...common,
      table_type: "macro",
      identifier,
      payload: "macro_output",
      schema,
    })),
  );
  let id = 10000;
  const rows: unknown[] = [];
  function add(table: string, device: string, time: number, output: object) {
    id++;
    rows.push({
      ...common,
      id,
      raw_id: id,
      device_id: device,
      device_name: device,
      timezone: "UTC",
      timestamp: timestamp(time),
      processed_timestamp: timestamp(time),
      _commit_timestamp: timestamp(time),
      workbook_version_id: "ambit-qa",
      macro_id: table,
      macro_name: table,
      questions_data: {},
      annotations: [],
      macro_output: output,
      macro_output_text: JSON.stringify(output),
    });
  }
  for (let minute = 0; minute < 3 * minutesPerDay; minute++) {
    const time = start + minute * 60000;
    const phase = 2 * Math.PI * ((minute % minutesPerDay) / minutesPerDay - 0.25);
    const light = Math.max(0, Math.sin(phase));
    const daytime = minute % minutesPerDay >= 360 && minute % minutesPerDay < 1080;
    sensors.forEach((_, sensor) => {
      const device = devices[sensor === 0 ? 0 : 1];
      for (const flash of daytime && minute % 10 === 0 ? [false, true] : [false]) {
        const when = time + (flash ? 45000 : 0);
        const output = readings(when, sensor, light, flash);
        add(absolute, device, when, output);
        if (sensor === 0 && minute < minutesPerDay)
          add(relative, device, when, readings(0, sensor, light, flash));
      }
    });
    if (minute % 5 === 0)
      devices.forEach((device, i) =>
        add(air, device, time, {
          heartbeat_time_utc: timestamp(time),
          air_temp_c: round(17 + i * 2 + 6 * Math.sin(phase - 0.5)),
          humidity: round(70 - i * 5 - 16 * Math.sin(phase - 0.5)),
        }),
      );
    if ((minute + 1) % 120 === 0 || minute + 1 === 3 * minutesPerDay)
      await timedListStore(
        "INSERT INTO macro_results SETTINGS insert_deduplicate=0, input_format_try_infer_datetimes=0 FORMAT JSONEachRow",
        rows.splice(0),
      );
  }
  return experiment;
}

export const firstAmbitReading = "2025-11-27T09:00:00.000Z";
const timeColumn = "measurement_time_utc";

interface ChartOptions {
  second?: "phi2" | "ref_trace";
  threeDays?: boolean;
  noX?: boolean;
  relativeLog?: boolean;
  useWebGL?: boolean;
  reference?: boolean;
}

export async function openAmbitChart(
  page: Page,
  chartType: "line" | "scatter",
  { second, threeDays, noX, relativeLog, useWebGL = false, reference }: ChartOptions = {},
) {
  const experiment = await findSeedExperiment();
  const api = process.env.E2E_API_URL ?? "http://localhost:3020";
  const endpoint = `${api}/api/v1/experiments/${experiment.id}/visualizations`;
  const showYield = second === "phi2" && threeDays && !noX;
  const name = showYield
    ? "Fluorescence and yield over time"
    : [
        relativeLog ? "Ambit elapsed log" : "Ambit UTC",
        chartType,
        "trace",
        second,
        threeDays && "three days",
        noX && "without X",
        useWebGL && "GL",
        reference && "reference",
      ]
        .filter(Boolean)
        .join(" ");
  const tableName = relativeLog ? relative : absolute;
  const body: CreateExperimentVisualizationBody = {
    name,
    chartType,
    chartFamily: "basic",
    config: {
      ...(showYield && { xAxisTitle: "Time (UTC)", showLegend: true }),
      xAxisType: relativeLog ? "log" : noX ? "linear" : "date",
      mode: chartType === "line" ? "lines" : "markers",
      useWebGL,
      referenceLines: reference
        ? [{ axis: "x", value: Date.parse(firstAmbitReading), label: "Start" }]
        : undefined,
    },
    dataConfig: {
      tableName,
      dataSources: [
        { role: "x", tableName, columnName: noX ? "" : timeColumn },
        { role: "y", tableName, columnName: "trace", timedList: true, alias: "Fluorescence" },
      ],
      filters: [{ column: "device_output", operator: "equals", value: "QA01" }],
    },
  };
  if (!threeDays)
    body.dataConfig.filters?.push({
      column: timeColumn,
      operator: "between",
      value: [firstAmbitReading, "2025-11-27T14:59:59Z"],
    });
  if (second)
    body.dataConfig.dataSources.push({
      role: "y",
      tableName,
      columnName: second,
      ...(showYield && { axis: "secondary", alias: "Photosystem II yield" }),
      timedList: second === "ref_trace" ? true : undefined,
    });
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
  await page.goto(
    `${process.env.E2E_BASE_URL ?? "http://localhost:3000"}/${locale}/platform/experiments/${experiment.id}/analysis/visualizations/${chart.id}`,
  );
}
