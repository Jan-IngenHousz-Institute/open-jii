import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

import type { AppliedCalibrationBlocks } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { calibrationRuns, deviceCalibrations, eq, sql } from "@repo/database";

import { TestHarness } from "../test/test-harness";

const MIGRATIONS = resolve(
  import.meta.dirname,
  "../../../../packages/database/postgres/migrations",
);

const APPROVED_AT = new Date("2026-10-01T09:00:00.000Z");
const WRITTEN_AT = new Date("2026-10-02T09:00:00.000Z");
const REPLACED_AT = new Date("2026-10-03T09:00:00.000Z");
const REPLACED_AGAIN_AT = new Date("2026-10-04T09:00:00.000Z");

interface LaterApproval {
  blocks: string[];
  at: Date;
}

/**
 * The statement that clears a written time, read from the migration itself so this spec cannot
 * drift from what ships. The file is found by what it creates, since its number changes when
 * another branch merges first.
 */
function clearingStatement(): string {
  const migration = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => readFileSync(resolve(MIGRATIONS, name), "utf8"))
    .find((text) => text.includes('CREATE TABLE "device_calibration_writes"'));
  if (migration === undefined) {
    throw new Error("No migration creates device_calibration_writes");
  }

  const statements = migration.split("--> statement-breakpoint");
  return statements[statements.length - 1];
}

function appliedBlocks(names: string[]): AppliedCalibrationBlocks {
  return Object.fromEntries(
    names.map((name) => [name, { status: "computed", coefficients: { slope: 1.02 } }]),
  );
}

describe("calibration write log backfill migration", () => {
  const testApp = TestHarness.App;
  let userId: string;
  let deviceId: string;
  let definitionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    deviceId = (await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" })).id;
    definitionId = (await testApp.createCalibrationDefinition({ name: "PAR", createdBy: userId }))
      .id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function approve(
    names: string[],
    validFrom: Date,
    written: Partial<typeof deviceCalibrations.$inferInsert> = {},
  ) {
    const [run] = await testApp.database
      .insert(calibrationRuns)
      .values({
        definitionId,
        deviceId,
        requestedBy: userId,
        inputSource: "bench_wizard",
        status: "approved",
      })
      .returning();
    const [calibration] = await testApp.database
      .insert(deviceCalibrations)
      .values({
        deviceId,
        runId: run.id,
        blocks: appliedBlocks(names),
        approvedBy: userId,
        validFrom,
        ...written,
      })
      .returning();
    return calibration.id;
  }

  it.each<{ name: string; par: boolean; led: boolean; later: LaterApproval[]; isKept: boolean }>([
    {
      name: "clears the time when a block in force failed",
      par: true,
      led: false,
      later: [],
      isKept: false,
    },
    {
      name: "keeps the time when a later approval replaced the failed block",
      par: true,
      led: false,
      later: [{ blocks: ["led"], at: REPLACED_AT }],
      isKept: true,
    },
    {
      name: "clears the time when a later approval replaced only the verified block",
      par: true,
      led: false,
      later: [{ blocks: ["par"], at: REPLACED_AT }],
      isKept: false,
    },
    {
      name: "clears the time when one approval replaced both blocks",
      par: true,
      led: false,
      later: [{ blocks: ["par", "led"], at: REPLACED_AT }],
      isKept: false,
    },
    {
      name: "keeps the time when the failed block was replaced before the verified one",
      par: true,
      led: false,
      later: [
        { blocks: ["led"], at: REPLACED_AT },
        { blocks: ["par"], at: REPLACED_AGAIN_AT },
      ],
      isKept: true,
    },
    {
      name: "clears the time of a write that verified nothing, replaced or not",
      par: false,
      led: false,
      later: [{ blocks: ["par", "led"], at: REPLACED_AT }],
      isKept: false,
    },
    {
      name: "keeps the time when every block verified",
      par: true,
      led: true,
      later: [{ blocks: ["led"], at: REPLACED_AT }],
      isKept: true,
    },
  ])("$name", async ({ par, led, later, isKept }) => {
    const calibrationId = await approve(["par", "led"], APPROVED_AT, {
      writtenToDeviceAt: WRITTEN_AT,
      writtenSerial: "MP-0042",
      writeResults: { par: { verified: par }, led: { verified: led } },
    });
    for (const { blocks, at } of later) {
      await approve(blocks, at);
    }

    await testApp.database.execute(sql.raw(clearingStatement()));

    const [row] = await testApp.database
      .select({
        writtenToDeviceAt: deviceCalibrations.writtenToDeviceAt,
        writtenSerial: deviceCalibrations.writtenSerial,
      })
      .from(deviceCalibrations)
      .where(eq(deviceCalibrations.id, calibrationId));
    expect(row).toEqual(
      isKept
        ? { writtenToDeviceAt: WRITTEN_AT, writtenSerial: "MP-0042" }
        : { writtenToDeviceAt: null, writtenSerial: null },
    );
  });
});
