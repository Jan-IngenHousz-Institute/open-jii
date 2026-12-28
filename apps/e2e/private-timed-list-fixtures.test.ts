import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  expectedTimedSeries,
  privateTimedReadings,
  readingsByTime,
} from "./private-timed-list-fixtures.ts";

let directory: string;
let filename: string;
const sample = () => Array.from({ length: 200 }, (_, index) => [{ t: 100 + index, v: index }]);

beforeEach(async () => {
  directory = await mkdtemp("/tmp/openjii-private-traces-test-");
  await chmod(directory, 0o700);
  filename = path.join(directory, "readings.json");
  await writeFile(filename, JSON.stringify(sample()), { mode: 0o600 });
  vi.stubEnv("E2E_PRIVATE_TIMED_READINGS", filename);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

describe("private timed sample input", () => {
  it("removes a common time origin without changing intervals or values", async () => {
    const readings = await privateTimedReadings();
    expect(readings).toHaveLength(200);
    expect(readings[0]).toEqual([{ t: 0, v: 0 }]);
    expect(readings[199]).toEqual([{ t: 199, v: 199 }]);
  });

  it("rejects additional metadata without repeating its value", async () => {
    const input = sample();
    Object.assign(input[0][0], { identifier: "private-marker" });
    await writeFile(filename, JSON.stringify(input));
    await expect(privateTimedReadings()).rejects.toThrow(
      "Expected 200 measurements containing only finite numeric t/v pairs",
    );
  });

  it("rejects a public-readable input file", async () => {
    await chmod(filename, 0o644);
    await expect(privateTimedReadings()).rejects.toThrow("owner-only file and directory");
  });

  it("rejects a public-readable containing directory", async () => {
    await chmod(directory, 0o755);
    await expect(privateTimedReadings()).rejects.toThrow("owner-only file and directory");
  });

  it("withholds malformed JSON contents", async () => {
    await writeFile(filename, "private-marker malformed JSON");
    await expect(privateTimedReadings()).rejects.toThrow(
      "Private sample is not readable JSON; contents are withheld",
    );
  });

  it("requires all 200 measurements", async () => {
    await writeFile(filename, JSON.stringify(sample().slice(1)));
    await expect(privateTimedReadings()).rejects.toThrow("Expected 200 measurements");
  });

  it("orders a burst by time without changing its baseline or reordering ties", async () => {
    const input = sample();
    input[0] = [
      { t: 102, v: 5 },
      { t: 100, v: 4 },
      { t: 100, v: 2 },
    ];
    await writeFile(filename, JSON.stringify(input));
    const [burst, next] = await privateTimedReadings();
    expect(readingsByTime(burst)).toEqual([
      { t: 0, v: 4 },
      { t: 0, v: 2 },
      { t: 2, v: 5 },
    ]);
    expect(readingsByTime([burst[0], next[0]])).toEqual([
      { t: 1, v: 1 },
      { t: 2, v: 5 },
    ]);
  });

  it("breaks equal reading times by X for the chart and by measurement for the API", () => {
    const { api, chart, baselines } = expectedTimedSeries([
      [
        { t: 2, v: 20 },
        { t: 3, v: 30 },
      ],
      [
        { t: 1, v: 10 },
        { t: 3, v: 31 },
        { t: 3, v: 32 },
      ],
      [
        { t: 1, v: 11 },
        { t: 3, v: 33 },
      ],
    ]);
    expect(api.map(({ v }) => v)).toEqual([10, 11, 20, 30, 31, 32, 33]);
    expect(chart.map(({ v }) => v)).toEqual([10, 11, 20, 31, 32, 33, 30]);
    expect(baselines.map(({ v }) => v)).toEqual([10, 11, 20]);
  });

  it("reserves one chart row per measurement before counting readings", async () => {
    const readings = sample().map(([point]) => Array.from({ length: 499 }, () => point));
    await writeFile(filename, JSON.stringify(readings));
    expect((await privateTimedReadings()).flat()).toHaveLength(99_800);

    readings[0].push({ t: 500, v: 1 });
    await writeFile(filename, JSON.stringify(readings));
    await expect(privateTimedReadings().then((rows) => rows.length)).rejects.toThrow(
      "at most 99800 readings",
    );
  });
});
