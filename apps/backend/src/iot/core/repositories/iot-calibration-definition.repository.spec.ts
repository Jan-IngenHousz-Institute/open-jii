import { faker } from "@faker-js/faker";

import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import {
  calibrationDefinitionVersions,
  calibrationDefinitions,
  createSecondaryDatabase,
  eq,
  sql,
} from "@repo/database";

import { assertSuccess } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "./iot-calibration-definition.repository";

const PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  steps: [
    {
      kind: "read",
      series: "par_sweep",
      read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
    },
  ],
};

const OUTPUT_SCHEMA = {
  blocks: { par: { spec: { type: "number" as const, min: 0.05, max: 100.0 } } },
};

describe("IotCalibrationDefinitionRepository", () => {
  const testApp = TestHarness.App;
  let repository: IotCalibrationDefinitionRepository;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    repository = testApp.module.get(IotCalibrationDefinitionRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const createDefinition = async (ownerId: string, name?: string) => {
    const created = await repository.create(
      {
        family: "minipar",
        name: name ?? `PAR calibration ${faker.string.uuid()}`,
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: OUTPUT_SCHEMA,
      },
      ownerId,
    );
    assertSuccess(created);
    return created.value[0];
  };

  // Names are not unique here any more than they are for a protocol or a workbook, so
  // two definitions may share one and neither supersedes the other.
  it("keeps two definitions that share a name as separate rows", async () => {
    const first = await createDefinition(userId, "MiniPAR factory calibration");
    const second = await createDefinition(userId, "MiniPAR factory calibration");

    expect(second.id).not.toBe(first.id);
    expect(first.version).toBe(1);
    expect(second.version).toBe(1);
  });

  it("round-trips the procedure and output schema through jsonb", async () => {
    const definition = await createDefinition(userId);

    const found = await repository.findById(definition.id);
    assertSuccess(found);
    expect(found.value?.captureProcedure).toEqual(PROCEDURE);
    expect(found.value?.outputSchema).toEqual(OUTPUT_SCHEMA);
  });

  it("lists public definitions to strangers and filters by family", async () => {
    const definition = await createDefinition(userId);
    const stranger = await testApp.createTestUser({ name: "Stranger" });

    const visible = await repository.listAccessible(stranger, { family: "minipar" });
    assertSuccess(visible);
    expect(visible.value.map((row) => row.id)).toContain(definition.id);

    const otherFamily = await repository.listAccessible(stranger, { family: "ambit" });
    assertSuccess(otherFamily);
    expect(otherFamily.value.map((row) => row.id)).not.toContain(definition.id);
  });

  it("updates a definition and leaves updatedAt to Postgres", async () => {
    const definition = await createDefinition(userId);
    const backdated = new Date("2020-01-01T00:00:00Z");
    await testApp.database
      .update(calibrationDefinitions)
      .set({ updatedAt: backdated })
      .where(eq(calibrationDefinitions.id, definition.id));

    const updated = await repository.update(definition.id, { name: "Renamed calibration" });
    assertSuccess(updated);
    expect(updated.value?.name).toBe("Renamed calibration");
    expect(updated.value?.updatedAt.getTime()).toBeGreaterThan(backdated.getTime());
  });

  /**
   * Racing the two directly proves nothing: they can serialize by accident and pass with no
   * lock at all. So a release of the open draft is held with the row locked, and New version
   * has to wait for it.
   */
  it("opens the next number from the released content when New version waits on a release", async () => {
    const definition = await createDefinition(userId);
    assertSuccess(await repository.release(definition.id, userId));
    assertSuccess(await repository.openDraft(definition.id));
    assertSuccess(await repository.update(definition.id, { script: "submit({ v: 2 })" }));

    const releasing = createSecondaryDatabase();
    const opening = createSecondaryDatabase();
    let released: () => void = () => undefined;
    let commit: () => void = () => undefined;
    const versionWritten = new Promise<void>((resolve) => {
      released = resolve;
    });
    const committing = new Promise<void>((resolve) => {
      commit = resolve;
    });
    try {
      const [{ pid }] = await opening.database.execute<{ pid: number }>(
        sql`SELECT pg_backend_pid() AS pid`,
      );

      const holding = releasing.database.transaction(async (tx) => {
        const [draft] = await tx
          .select()
          .from(calibrationDefinitions)
          .where(eq(calibrationDefinitions.id, definition.id))
          .for("update");
        await tx.insert(calibrationDefinitionVersions).values({
          definitionId: draft.id,
          version: draft.version,
          captureProcedure: draft.captureProcedure,
          script: draft.script,
          outputSchema: draft.outputSchema,
          minFirmwareVersion: draft.minFirmwareVersion,
          maxFirmwareVersion: draft.maxFirmwareVersion,
          createdBy: userId,
        });
        released();
        await committing;
      });
      await versionWritten;

      const newVersion = new IotCalibrationDefinitionRepository(opening.database).openDraft(
        definition.id,
      );
      await waitUntilBlocked(Number(pid));

      commit();
      await holding;
      const opened = await newVersion;

      assertSuccess(opened);
      expect(opened.value).toMatchObject({ version: 3, script: "submit({ v: 2 })" });
      const versionTwo = await repository.findRelease(definition.id, 2);
      assertSuccess(versionTwo);
      expect(versionTwo.value?.script).toBe("submit({ v: 2 })");
    } finally {
      // A New version that never waited leaves the release holding its lock.
      commit();
      await releasing.close();
      await opening.close();
    }
  });

  /** Scoped to one backend: the harness and the holder are connected too. */
  const waitUntilBlocked = async (pid: number) => {
    for (let attempt = 0; attempt < 60; attempt++) {
      const [{ waiting }] = await testApp.database.execute<{ waiting: number }>(
        sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE pid = ${pid} AND wait_event_type = 'Lock'`,
      );
      if (Number(waiting) > 0) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`backend ${pid} never waited on the calibration row`);
  };

  it("lists definitions and releases without what they run", async () => {
    const definition = await createDefinition(userId);
    assertSuccess(await repository.release(definition.id, userId));

    const definitions = await repository.listAccessible(userId);
    const releases = await repository.listReleases(definition.id);

    assertSuccess(definitions);
    assertSuccess(releases);
    expect(definitions.value).toHaveLength(1);
    expect(releases.value).toMatchObject([{ definitionId: definition.id, version: 1 }]);
    for (const row of [...definitions.value, ...releases.value]) {
      expect(row).not.toHaveProperty("captureProcedure");
      expect(row).not.toHaveProperty("script");
      expect(row).not.toHaveProperty("outputSchema");
    }
  });

  it("deletes a definition", async () => {
    const definition = await createDefinition(userId);

    const deleted = await repository.delete(definition.id);
    assertSuccess(deleted);

    const found = await repository.findById(definition.id);
    assertSuccess(found);
    expect(found.value).toBeNull();
  });
});
