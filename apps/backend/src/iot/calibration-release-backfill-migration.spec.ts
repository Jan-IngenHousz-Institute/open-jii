import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

import type {
  CalibrationBlocks,
  CalibrationRunStatus,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  calibrationDefinitionVersions,
  calibrationDefinitions,
  calibrationRuns,
  eq,
  sql,
} from "@repo/database";

import { TestHarness } from "../test/test-harness";

const MIGRATIONS = resolve(
  import.meta.dirname,
  "../../../../packages/database/postgres/migrations",
);
const BACKFILL_MARKER = "-- Hand-added backfill.";

const COMPUTED_BLOCKS: CalibrationBlocks = {
  par: { status: "computed", coefficients: { slope: 1.02, intercept: 0.4 } },
};
const NO_COEFFICIENTS: CalibrationBlocks = {
  par: { status: "rejected", reason: "R-squared below 0.99" },
};

interface RunRow {
  status: CalibrationRunStatus;
  blocks?: CalibrationBlocks;
  errorMessage?: string;
}

/**
 * The statements the migration adds after the generated ones, read from the file itself so
 * this spec cannot drift from what ships. The file is found by what it creates, since its
 * number changes when another branch merges first.
 */
function backfillStatements(): string[] {
  const migration = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => readFileSync(resolve(MIGRATIONS, name), "utf8"))
    .find((text) => text.includes('CREATE TABLE "calibration_definition_versions"'));
  if (migration === undefined) {
    throw new Error("No migration creates calibration_definition_versions");
  }

  const backfill = migration.slice(migration.indexOf(BACKFILL_MARKER));
  return backfill
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

describe("calibration release backfill migration", () => {
  const testApp = TestHarness.App;
  let userId: string;
  let deviceId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    deviceId = (await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" })).id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function definitionWithRuns(name: string, runs: RunRow[]) {
    const definition = await testApp.createCalibrationDefinition({ name, createdBy: userId });
    for (const [index, run] of runs.entries()) {
      await testApp.database.insert(calibrationRuns).values({
        ...run,
        definitionId: definition.id,
        deviceId,
        requestedBy: userId,
        inputSource: "bench_wizard",
        createdAt: new Date(Date.UTC(2026, 9, 13 + index)),
      });
    }
    return definition.id;
  }

  async function runBackfill() {
    for (const statement of backfillStatements()) {
      await testApp.database.execute(sql.raw(statement));
    }
  }

  async function versionsOf(definitionId: string) {
    return testApp.database
      .select()
      .from(calibrationDefinitionVersions)
      .where(eq(calibrationDefinitionVersions.definitionId, definitionId));
  }

  async function versionIdsOfRuns(definitionId: string) {
    const runs = await testApp.database
      .select({ versionId: calibrationRuns.definitionVersionId })
      .from(calibrationRuns)
      .where(eq(calibrationRuns.definitionId, definitionId));
    return runs.map(({ versionId }) => versionId);
  }

  it("releases a calibration whose run produced coefficients, dated at its first run", async () => {
    const computed = await definitionWithRuns("Computed", [
      { status: "compute_failed", errorMessage: "Script raised ValueError" },
      { status: "computed", blocks: COMPUTED_BLOCKS },
    ]);

    await runBackfill();

    const versions = await versionsOf(computed);
    expect(versions).toHaveLength(1);
    expect(versions[0].version).toBe(1);
    expect(versions[0].createdBy).toBe(userId);
    expect(versions[0].createdAt).toEqual(new Date(Date.UTC(2026, 9, 13)));
    const [definition] = await testApp.database
      .select()
      .from(calibrationDefinitions)
      .where(eq(calibrationDefinitions.id, computed));
    expect(versions[0].script).toBe(definition.script);
    expect(versions[0].captureProcedure).toEqual(definition.captureProcedure);
    expect(await versionIdsOfRuns(computed)).toEqual([versions[0].id, versions[0].id]);
  });

  it("counts an approved run, and a rejected one whose blocks computed", async () => {
    const approved = await definitionWithRuns("Approved", [
      { status: "approved", blocks: COMPUTED_BLOCKS },
    ]);
    const rejected = await definitionWithRuns("Rejected after computing", [
      { status: "rejected", blocks: COMPUTED_BLOCKS },
    ]);

    await runBackfill();

    expect(await versionsOf(approved)).toHaveLength(1);
    expect(await versionsOf(rejected)).toHaveLength(1);
  });

  it("leaves a calibration whose runs only failed as a draft with test runs", async () => {
    const failed = await definitionWithRuns("Failed", [
      { status: "compute_failed", errorMessage: "Script raised ValueError" },
      { status: "error", errorMessage: "Sandbox timed out" },
    ]);

    await runBackfill();

    expect(await versionsOf(failed)).toEqual([]);
    expect(await versionIdsOfRuns(failed)).toEqual([null, null]);
  });

  // A reviewer closes a failed run by rejecting it, so rejected alone proves no fit.
  it("does not count a failed run that was then rejected", async () => {
    const rejectedError = await definitionWithRuns("Rejected after an error", [
      { status: "rejected", errorMessage: "Sandbox timed out" },
    ]);
    const noCoefficients = await definitionWithRuns("No block produced coefficients", [
      {
        status: "compute_failed",
        blocks: NO_COEFFICIENTS,
        errorMessage: "No block produced coefficients",
      },
      {
        status: "rejected",
        blocks: NO_COEFFICIENTS,
        errorMessage: "No block produced coefficients",
      },
    ]);

    await runBackfill();

    expect(await versionsOf(rejectedError)).toEqual([]);
    expect(await versionsOf(noCoefficients)).toEqual([]);
    expect(await versionIdsOfRuns(noCoefficients)).toEqual([null, null]);
  });

  it("leaves a calibration nobody ran as a draft", async () => {
    const unused = await definitionWithRuns("Unused", []);

    await runBackfill();

    expect(await versionsOf(unused)).toEqual([]);
  });
});
