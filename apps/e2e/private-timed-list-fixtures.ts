import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

import { DATA_QUERY_MAX_LIMIT } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  zExperimentVisualization,
  zExperimentVisualizationList,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { assertSafeFixtureDatabase, findSeedExperiment, locale } from "./helpers.ts";
import { plottedSeries, timedListStore } from "./timed-list-fixtures.ts";

export const PRIVATE_TIMED_TABLE = "private_timed_qa";
const api = process.env.E2E_API_URL ?? "http://localhost:3020";
interface Reading {
  t: number;
  v: number;
}

export function readingsByTime(readings: readonly Reading[]) {
  return [...readings].sort((a, b) => a.t - b.t);
}

export function expectedTimedSeries(measurements: Reading[][]) {
  // Only the chart orders by relative_time. For equal reading times, it compares
  // the first time in each measurement before the measurement ID and list position.
  const byX = [...measurements].sort(([a], [b]) => a.t - b.t);
  return {
    api: readingsByTime(measurements.flat()),
    chart: readingsByTime(byX.flat()),
    baselines: byX.map(([first]) => first),
  };
}

function isTrace(value: unknown): value is Reading[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (point: unknown) =>
        point !== null &&
        typeof point === "object" &&
        Object.keys(point).length === 2 &&
        "t" in point &&
        typeof point.t === "number" &&
        Number.isFinite(point.t) &&
        "v" in point &&
        typeof point.v === "number" &&
        Number.isFinite(point.v),
    )
  );
}

function assertPrivateLocalStack() {
  assertSafeFixtureDatabase();
  const hosts = [api, process.env.E2E_BASE_URL ?? "http://localhost:3000"];
  if (
    process.env.E2E_ALLOW_UNSAFE_DATABASE === "1" ||
    hosts.some((url) => !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname))
  )
    throw new Error("Private samples require a disposable loopback stack");
}

export async function privateTimedReadings() {
  const filename = process.env.E2E_PRIVATE_TIMED_READINGS;
  if (!filename) throw new Error("An authorized private time/value sample is required");
  const resolved = await realpath(filename);
  const repository = await realpath(path.join(import.meta.dirname, "../.."));
  const relative = path.relative(repository, resolved);
  if (
    !relative.startsWith(`..${path.sep}`) ||
    !resolved.startsWith(`${await realpath("/tmp")}${path.sep}`)
  )
    throw new Error("Private samples must stay in temporary storage outside the checkout");
  const file = await stat(resolved);
  const directory = await stat(path.dirname(resolved));
  if (
    (file.mode & 0o777) !== 0o600 ||
    (directory.mode & 0o777) !== 0o700 ||
    file.uid !== process.getuid?.() ||
    !file.isFile() ||
    file.size > 25 * 1024 * 1024
  )
    throw new Error("Private samples require an owner-only file and directory");
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(resolved, "utf8"));
  } catch {
    throw new Error("Private sample is not readable JSON; contents are withheld");
  }
  if (!Array.isArray(parsed) || parsed.length !== 200 || !parsed.every(isTrace))
    throw new Error("Expected 200 measurements containing only finite numeric t/v pairs");
  // The chart also returns one baseline row per measurement.
  const maxReadings = DATA_QUERY_MAX_LIMIT - parsed.length;
  if (parsed.reduce((count, trace) => count + trace.length, 0) > maxReadings)
    throw new Error(`The full chart check accepts at most ${maxReadings} readings`);
  const origin = parsed.reduce(
    (minimum, trace) => trace.reduce((time, point) => Math.min(time, point.t), minimum),
    Infinity,
  );
  return parsed.map((trace) => trace.map(({ t, v }) => ({ t: t - origin, v })));
}

export async function seedPrivateTimedReadings() {
  assertPrivateLocalStack();
  const experiment = await findSeedExperiment();
  const readings = await privateTimedReadings();
  const common = {
    experiment_id: experiment.id,
    workbook_version_id: "private-timed-qa",
    macro_id: PRIVATE_TIMED_TABLE,
    macro_name: "Private timed readings",
    annotations: [],
    _commit_version: Date.now(),
    _commit_timestamp: "2000-01-01 00:00:00",
    processed_timestamp: new Date().toISOString().replace("T", " ").replace("Z", ""),
  };
  try {
    await timedListStore(
      `ALTER TABLE macro_results DELETE WHERE experiment_id = '${experiment.id}' AND macro_id = '${PRIVATE_TIMED_TABLE}' SETTINGS mutations_sync=1`,
    );
    await timedListStore(
      `ALTER TABLE payload_schemas DELETE WHERE experiment_id = '${experiment.id}' AND identifier = '${PRIVATE_TIMED_TABLE}' SETTINGS mutations_sync=1`,
    );
    await timedListStore(
      "INSERT INTO macro_results FORMAT JSONEachRow",
      readings.map((trace, index) => {
        const output = {
          relative_time: trace[0].t,
          baseline: trace[0].v,
          trace,
          measurement: index + 1,
        };
        return {
          ...common,
          id: index + 1,
          raw_id: index + 1,
          device_name: "Local QA sensor",
          timestamp: new Date(Date.UTC(2000, 0, 1) + index * 1000)
            .toISOString()
            .replace("T", " ")
            .replace("Z", ""),
          macro_output: output,
          macro_output_text: JSON.stringify(output),
          questions_data: {},
        };
      }),
    );
    await timedListStore("INSERT INTO payload_schemas FORMAT JSONEachRow", [
      {
        experiment_id: experiment.id,
        table_type: "macro",
        identifier: PRIVATE_TIMED_TABLE,
        payload: "macro_output",
        schema:
          "OBJECT<relative_time: DOUBLE, baseline: DOUBLE, measurement: BIGINT, trace: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>>",
        _commit_version: Date.now(),
      },
    ]);
  } catch {
    throw new Error("Private sample loading failed; response details are withheld");
  }
  return { experiment, readings };
}

export async function openPrivateTimedChart(
  page: Page,
  type: "line" | "scatter",
  measurement?: number,
) {
  assertPrivateLocalStack();
  const experiment = await findSeedExperiment();
  const name = measurement ? "AMBIT single burst" : `AMBIT relative-time ${type}`;
  const endpoint = `${api}/api/v1/experiments/${experiment.id}/visualizations`;
  const data = {
    name,
    description: "Authorized 200-measurement sample. Relative times; identifying metadata removed.",
    chartFamily: "basic",
    chartType: type,
    config: {
      xAxisTitle: "Relative trace time",
      yAxisTitle: "Reading",
      xAxisType: "linear",
      yAxisType: "linear",
      showLegend: true,
      showGrid: true,
      mode: type === "line" ? "lines+markers" : "markers",
      color: ["#2563eb", "#16a34a"],
    },
    dataConfig: {
      tableName: PRIVATE_TIMED_TABLE,
      ...(measurement
        ? { filters: [{ column: "measurement", operator: "equals", value: String(measurement) }] }
        : {}),
      dataSources: [
        { tableName: PRIVATE_TIMED_TABLE, columnName: "relative_time", role: "x" },
        {
          tableName: PRIVATE_TIMED_TABLE,
          columnName: "trace",
          role: "y",
          timedList: true,
          alias: "Trace readings",
        },
        {
          tableName: PRIVATE_TIMED_TABLE,
          columnName: "baseline",
          role: "y",
          alias: "First reading per measurement",
        },
      ],
    },
  };
  const listed = await page.request.get(endpoint);
  expect(listed.ok()).toBe(true);
  const existing = zExperimentVisualizationList
    .parse(await listed.json())
    .find((chart) => chart.name === name);
  const saved = existing
    ? await page.request.patch(`${endpoint}/${existing.id}`, { data })
    : await page.request.post(endpoint, { data });
  expect(saved.ok()).toBe(true);
  const chart = zExperimentVisualization.parse(await saved.json());
  await page.goto(
    `${process.env.E2E_BASE_URL ?? "http://localhost:3000"}/${locale}/platform/experiments/${experiment.id}/analysis/visualizations/${chart.id}`,
  );
  await expect.poll(async () => (await plottedSeries(page)).length).toBe(2);
  return { experiment, chart };
}
