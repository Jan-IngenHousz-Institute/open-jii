import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

import type { CalibrationRunStatus } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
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

  async function definitionWithRuns(name: string, statuses: CalibrationRunStatus[]) {
    const definition = await testApp.createCalibrationDefinition({ name, createdBy: userId });
    for (const [index, status] of statuses.entries()) {
      await testApp.database.insert(calibrationRuns).values({
        definitionId: definition.id,
        deviceId,
        requestedBy: userId,
        inputSource: "bench_wizard",
        status,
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
    const computed = await definitionWithRuns("Computed", ["compute_failed", "computed"]);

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

  it("counts an approved or a rejected run as having produced coefficients", async () => {
    const approved = await definitionWithRuns("Approved", ["approved"]);
    const rejected = await definitionWithRuns("Rejected", ["rejected"]);

    await runBackfill();

    expect(await versionsOf(approved)).toHaveLength(1);
    expect(await versionsOf(rejected)).toHaveLength(1);
  });

  // An unedited calibration run twice without a result was nearly released this way.
  it("leaves a calibration whose runs only failed as a draft with test runs", async () => {
    const failed = await definitionWithRuns("Failed", ["compute_failed", "error"]);

    await runBackfill();

    expect(await versionsOf(failed)).toEqual([]);
    expect(await versionIdsOfRuns(failed)).toEqual([null, null]);
  });

  it("leaves a calibration nobody ran as a draft", async () => {
    const unused = await definitionWithRuns("Unused", []);

    await runBackfill();

    expect(await versionsOf(unused)).toEqual([]);
  });
});
