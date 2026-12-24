import { faker } from "@faker-js/faker";
import { StatusCodes } from "http-status-codes";

import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { blocksInForce } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  calibrationRuns,
  createSecondaryDatabase,
  deviceCalibrationWrites,
  deviceCalibrations,
  eq,
  sql,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { assertFailure, assertSuccess } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "./iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "./iot-calibration-run.repository";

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

const BLOCKS = {
  par: { status: "computed" as const, coefficients: { spec: 1.19 }, quality: { passed: true } },
};

/** What approval actually stores: computed blocks without their status. */
const APPLIED = { par: { coefficients: { spec: 1.19 }, quality: { passed: true } } };

/** The backend that waits for a lock `holderPid` holds, once one does. */
async function waitUntilBlockedBehind(observer: DatabaseInstance, holderPid: number) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const blocked = await observer.execute<{ pid: number }>(
      sql`SELECT pid FROM pg_stat_activity WHERE ${holderPid} = ANY(pg_blocking_pids(pid))`,
    );
    if (blocked.length > 0) {
      return blocked[0].pid;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Nothing ever waited on backend ${holderPid}'s locks`);
}

describe("IotCalibrationRunRepository", () => {
  const testApp = TestHarness.App;
  let repository: IotCalibrationRunRepository;
  let definitionRepository: IotCalibrationDefinitionRepository;
  let userId: string;
  let deviceId: string;
  let definitionId: string;
  let definitionVersionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Operator" });
    repository = testApp.module.get(IotCalibrationRunRepository);
    definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);

    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" });
    deviceId = device.id;

    const definition = await definitionRepository.create(
      {
        family: "minipar",
        name: `PAR calibration ${faker.string.uuid()}`,
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: { blocks: { par: { spec: { type: "number" } } } },
      },
      userId,
    );
    assertSuccess(definition);
    definitionId = definition.value[0].id;

    definitionVersionId = await testApp.releaseCalibrationDefinition(definitionId, userId);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const createComputedRun = async () => {
    const run = await repository.create({
      definitionId,
      definitionVersionId,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
      payload: { par_sweep: [{ par_raw: 148.2 }] },
    });
    assertSuccess(run);
    const computed = await repository.saveResult(run.value.id, {
      status: "computed",
      blocks: BLOCKS,
    });
    assertSuccess(computed);
    return computed.value;
  };

  /** A report of a write the unit had not taken before, unless `writeId` names an earlier one. */
  const report = (
    writeResults: CalibrationWriteResults,
    extra: Partial<Parameters<IotCalibrationRunRepository["markWritten"]>[1]> = {},
  ) => ({
    writeId: crypto.randomUUID(),
    reportedBy: userId,
    writeResults,
    exchanges: Object.fromEntries(
      Object.keys(writeResults).map((block) => [block, [{ command: `set_${block}`, reply: null }]]),
    ),
    ...extra,
  });

  it("persists a run and joins the definition version", async () => {
    const run = await createComputedRun();

    expect(run.status).toBe("computed");
    expect(run.blocks).toEqual(BLOCKS);
    expect(run.definitionVersion).toBe(1);
    expect(run.finishedAt).not.toBeNull();

    const listed = await repository.listByDevice(deviceId);
    assertSuccess(listed);
    expect(listed.value.map((row) => row.id)).toContain(run.id);
  });

  // The number is the version row's, so a run keeps it after the calibration moves on.
  it("reads a run's version number from the version it recorded", async () => {
    const run = await createComputedRun();
    assertSuccess(await definitionRepository.openDraft(definitionId));

    const found = await repository.findById(run.id);
    const listed = await repository.listByDevice(deviceId);

    assertSuccess(found);
    expect(found.value?.definitionVersion).toBe(1);
    assertSuccess(listed);
    expect(listed.value.find((row) => row.id === run.id)?.definitionVersion).toBe(1);
  });

  it("gives a test run no version number", async () => {
    assertSuccess(await definitionRepository.openDraft(definitionId));
    const created = await repository.create({
      definitionId,
      definitionVersionId: null,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
    });
    assertSuccess(created);

    const listed = await repository.listByDevice(deviceId);

    expect(created.value.definitionVersion).toBeNull();
    assertSuccess(listed);
    expect(listed.value.map((row) => row.definitionVersion)).toEqual([null]);
  });

  it("keeps the sitting a run was recorded in, and none for a run outside one", async () => {
    const sittingId = crypto.randomUUID();
    const inSitting = await repository.create({
      definitionId,
      definitionVersionId,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
      sittingId,
    });
    assertSuccess(inSitting);
    const alone = await createComputedRun();

    const found = await repository.findById(inSitting.value.id);
    const listed = await repository.listByDevice(deviceId);

    assertSuccess(found);
    expect(found.value?.sittingId).toBe(sittingId);
    assertSuccess(listed);
    expect(Object.fromEntries(listed.value.map((row) => [row.id, row.sittingId]))).toEqual({
      [inSitting.value.id]: sittingId,
      [alone.id]: null,
    });
  });

  it("approves a run and supersedes the calibration whose only block it holds", async () => {
    const first = await createComputedRun();
    const firstApproved = await repository.approve(first.id, deviceId, APPLIED, userId);
    assertSuccess(firstApproved);

    const second = await createComputedRun();
    const secondApproved = await repository.approve(second.id, deviceId, APPLIED, userId);
    assertSuccess(secondApproved);

    const history = await repository.listCalibrationSummariesByDevice(deviceId);
    assertSuccess(history);
    expect(history.value).toMatchObject([
      { id: secondApproved.value.id, runId: second.id, supersededAt: null },
      { id: firstApproved.value.id, supersededAt: secondApproved.value.validFrom },
    ]);

    const approvedRun = await repository.findById(second.id);
    assertSuccess(approvedRun);
    expect(approvedRun.value?.status).toBe("approved");
    expect(approvedRun.value?.reviewedBy).toBe(userId);
  });

  it("rejects a computed run", async () => {
    const run = await createComputedRun();

    const rejected = await repository.reject(run.id, userId);
    assertSuccess(rejected);
    expect(rejected.value.status).toBe("rejected");

    const history = await repository.listCalibrationSummariesByDevice(deviceId);
    assertSuccess(history);
    expect(history.value).toEqual([]);
  });

  // A partial session: the PAR gain fitted, the LED fit failed its gates, the
  // baseline was never attempted. The run is usable and only PAR is applied.
  it("keeps rejected and skipped blocks on the run while applying only computed ones", async () => {
    const run = await repository.create({
      definitionId,
      definitionVersionId,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
    });
    assertSuccess(run);
    const partial = {
      par: { status: "computed" as const, coefficients: { spec: 1.19 } },
      led: { status: "rejected" as const, reason: "R-squared below 0.99" },
      baseline: { status: "skipped" as const, reason: "dark fixture not confirmed" },
    };
    const computed = await repository.saveResult(run.value.id, {
      status: "computed",
      blocks: partial,
    });
    assertSuccess(computed);
    expect(computed.value.blocks).toEqual(partial);

    const approved = await repository.approve(
      run.value.id,
      deviceId,
      { par: { coefficients: { spec: 1.19 } } },
      userId,
    );
    assertSuccess(approved);
    expect(Object.keys(approved.value.blocks)).toEqual(["par"]);

    const stored = await repository.findById(run.value.id);
    assertSuccess(stored);
    expect(stored.value?.blocks).toEqual(partial);
  });

  it("records the device write-back on the applied row", async () => {
    const run = await createComputedRun();
    const approved = await repository.approve(run.id, deviceId, APPLIED, userId);
    assertSuccess(approved);
    expect(approved.value.writtenToDeviceAt).toBeNull();
    expect(approved.value.writeResults).toBeNull();

    const firstReport = report(
      { par: { verified: true } },
      {
        postInfo: { helloReply: "cal_par_slope=1.19" },
        verification: { par_check: [{ par: 402.9, par_ref: 402.2 }] },
      },
    );
    const written = await repository.markWritten(approved.value.id, firstReport);
    assertSuccess(written);
    expect(written.value.writtenToDeviceAt).not.toBeNull();
    expect(written.value.writeResults).toEqual({ par: { verified: true } });
    expect(written.value.verification).toEqual({ par_check: [{ par: 402.9, par_ref: 402.2 }] });

    // The wizard reports the write before the check and again after it; the first
    // report keeps the time the coefficients reached the device.
    const reported = await repository.markWritten(
      approved.value.id,
      report({ par: { verified: true } }, { writeId: firstReport.writeId }),
    );
    assertSuccess(reported);
    expect(reported.value.writtenToDeviceAt).toEqual(written.value.writtenToDeviceAt);
    expect(reported.value.verification).toBeNull();

    const stored = await repository.findById(run.id);
    assertSuccess(stored);
    expect(stored.value?.postInfo).toEqual({ helloReply: "cal_par_slope=1.19" });
  });

  // The serial on record names the unit the stored write time belongs to.
  it("keeps the first accepted report's serial", async () => {
    const run = await createComputedRun();
    const approved = await repository.approve(run.id, deviceId, APPLIED, userId);
    assertSuccess(approved);

    const first = await repository.markWritten(
      approved.value.id,
      report({ par: { verified: true } }, { reportedSerial: "a4cf12aa93b0" }),
    );
    assertSuccess(first);
    expect(first.value.writtenSerial).toBe("a4cf12aa93b0");

    const second = await repository.markWritten(
      approved.value.id,
      report({ par: { verified: true } }, { reportedSerial: "A4:CF:12:AA:93:B0" }),
    );
    assertSuccess(second);
    expect(second.value.writtenSerial).toBe("a4cf12aa93b0");
  });

  it("keeps no serial when the first accepted report named none", async () => {
    const run = await createComputedRun();
    const approved = await repository.approve(run.id, deviceId, APPLIED, userId);
    assertSuccess(approved);

    const first = await repository.markWritten(
      approved.value.id,
      report({
        par: { verified: true },
      }),
    );
    assertSuccess(first);

    const second = await repository.markWritten(
      approved.value.id,
      report({ par: { verified: true } }, { reportedSerial: "a4cf12aa93b0" }),
    );
    assertSuccess(second);
    expect(second.value.writtenSerial).toBeNull();
  });

  describe("findPageByDefinition", () => {
    const findPage = (page = 1, pageSize = 20) =>
      repository.findPageByDefinition({ definitionId, userId, testRuns: false }, page, pageSize);

    it("lists this calibration's runs on the caller's devices only, each block cut to coefficients and R²", async () => {
      const run = await createComputedRun();
      const stranger = await testApp.createTestUser({ name: "Stranger" });
      const otherDevice = await testApp.createIotDevice({
        createdBy: stranger,
        deviceType: "minipar",
      });
      const elsewhere = await repository.create({
        definitionId,
        definitionVersionId,
        deviceId: otherDevice.id,
        requestedBy: userId,
        inputSource: "bench_wizard",
        status: "running",
      });
      assertSuccess(elsewhere);

      const listed = await findPage();

      assertSuccess(listed);
      expect(listed.value).toMatchObject({
        items: [
          {
            id: run.id,
            blocks: { par: { status: "computed", coefficients: { spec: 1.19 }, r2: null } },
          },
        ],
        totalCount: 1,
        testRunCount: 0,
      });
    });

    // Runs of one sitting can share a time, and a page that ordered on it alone could repeat one.
    it("gives every run exactly one place across the pages when their times are equal", async () => {
      const ids: string[] = [];
      for (let index = 0; index < 5; index++) {
        ids.push((await createComputedRun()).id);
      }
      await testApp.database
        .update(calibrationRuns)
        .set({ createdAt: new Date("2026-12-01T10:00:00Z") })
        .where(eq(calibrationRuns.definitionId, definitionId));

      const paged: string[] = [];
      for (const page of [1, 2, 3]) {
        const listed = await findPage(page, 2);
        assertSuccess(listed);
        expect(listed.value.totalCount).toBe(5);
        paged.push(...listed.value.items.map(({ id }) => id));
      }

      expect(paged).toEqual([...ids].sort().reverse());
    });

    it("names the people as the run's own page does, and keeps a run whose requester has no profile", async () => {
      const run = await createComputedRun();
      const nameless = await testApp.createTestUser({ createProfile: false });
      const unprofiled = await repository.create({
        definitionId,
        definitionVersionId,
        deviceId,
        requestedBy: nameless,
        inputSource: "bench_wizard",
        status: "running",
      });
      assertSuccess(unprofiled);

      const listed = await findPage();
      const detail = await repository.findDetailById(unprofiled.value.id);

      assertSuccess(listed);
      assertSuccess(detail);
      expect(listed.value.items.map((row) => [row.id, row.requestedByName])).toEqual([
        [unprofiled.value.id, detail.value?.requestedByName],
        [run.id, "Calibration Operator"],
      ]);
    });
  });

  describe("what a later approval replaces", () => {
    const approveBlocks = async (blocks: Record<string, { coefficients: { spec: number } }>) => {
      const run = await createComputedRun();
      const approved = await repository.approve(run.id, deviceId, blocks, userId);
      assertSuccess(approved);
      return approved.value;
    };

    const readBack = async (calibrationId: string) => {
      const stored = await repository.findCalibrationById(calibrationId);
      assertSuccess(stored);
      if (stored.value === null) {
        throw new Error("The calibration is gone");
      }
      return stored.value;
    };

    const verifiedFor = (names: string[]): CalibrationWriteResults =>
      Object.fromEntries(names.map((name) => [name, { verified: true }]));

    const EARLIER = {
      par: { coefficients: { spec: 1.19 } },
      led: { coefficients: { spec: 0.8 } },
    };

    describe.each([
      { overlap: "disjoint", later: ["spec"], replaced: [], inForce: ["led", "par"] },
      { overlap: "overlapping", later: ["par", "spec"], replaced: ["par"], inForce: ["led"] },
      { overlap: "equal", later: ["par", "led"], replaced: ["led", "par"], inForce: [] },
    ])("a later approval with $overlap blocks", ({ later, replaced, inForce }) => {
      const approveLater = () =>
        approveBlocks(
          Object.fromEntries(later.map((name) => [name, { coefficients: { spec: 2 } }])),
        );

      it("replaces only the blocks it holds too", async () => {
        const earlier = await approveBlocks(EARLIER);
        const next = await approveLater();

        const stored = await readBack(earlier.id);

        const names = Object.keys(EARLIER);
        expect(stored.blockSupersededAt).toEqual(
          Object.fromEntries(
            names.map((name) => [name, replaced.includes(name) ? next.validFrom : null]),
          ),
        );
        expect(stored.supersededAt).toEqual(inForce.length === 0 ? next.validFrom : null);
        expect(Object.keys(blocksInForce(stored)).sort()).toEqual(inForce);
        expect(next.supersededAt).toBeNull();
      });

      it("keeps a write reported before it", async () => {
        const earlier = await approveBlocks(EARLIER);
        const written = await repository.markWritten(
          earlier.id,
          report(verifiedFor(["par", "led"])),
        );
        assertSuccess(written);
        await approveLater();

        const stored = await readBack(earlier.id);

        expect(stored.writtenToDeviceAt).toEqual(written.value.writtenToDeviceAt);
        expect(stored.blockWrittenAt).toEqual(written.value.blockWrittenAt);
        expect(stored.writes).toEqual(written.value.writes);
      });

      it("takes a write reported after it only while a block is in force", async () => {
        const earlier = await approveBlocks(EARLIER);
        const next = await approveLater();

        const written = await repository.markWritten(earlier.id, report(verifiedFor(inForce)));

        const stored = await readBack(earlier.id);
        if (inForce.length === 0) {
          assertFailure(written);
          expect(written.error.code).toBe("CALIBRATION_SUPERSEDED");
          expect(written.error.details).toEqual({ supersededAt: next.validFrom.toISOString() });
          expect(stored.writes).toEqual([]);
          expect(stored.writtenToDeviceAt).toBeNull();
          return;
        }
        assertSuccess(written);
        expect(stored.writtenToDeviceAt).toEqual(stored.writes[0].reportedAt);
        expect(Object.keys(stored.writeResults ?? {}).sort()).toEqual(inForce);
      });
    });

    // The unit may hold the older value of a replaced block, so the log keeps that it was sent.
    it("logs a report of a replaced block and changes nothing else about the block", async () => {
      const earlier = await approveBlocks(EARLIER);
      await approveBlocks({ par: { coefficients: { spec: 2 } } });

      const written = await repository.markWritten(
        earlier.id,
        report({ par: { verified: true }, led: { verified: false } }),
      );

      assertSuccess(written);
      expect(written.value.writes).toHaveLength(1);
      expect(written.value.writes[0].results).toEqual({
        par: { verified: true },
        led: { verified: false },
      });
      expect(written.value.writeResults).toEqual({ led: { verified: false } });
      expect(written.value.blockWrittenAt).toEqual({ par: null, led: null });
      expect(written.value.writtenToDeviceAt).toBeNull();
    });

    it("counts a calibration as written once its only unverified block is replaced", async () => {
      const earlier = await approveBlocks(EARLIER);
      const partly = await repository.markWritten(
        earlier.id,
        report(
          { par: { verified: true }, led: { verified: false } },
          { reportedSerial: "a4cf12aa93b0" },
        ),
      );
      assertSuccess(partly);
      expect(partly.value.writtenToDeviceAt).toBeNull();

      await approveBlocks({ led: { coefficients: { spec: 2 } } });

      const stored = await readBack(earlier.id);
      expect(stored.writtenToDeviceAt).toEqual(stored.writes[0].reportedAt);
      expect(stored.writtenSerial).toBe("a4cf12aa93b0");
    });

    it("dates a calibration replaced block by block from the last replacement", async () => {
      const earlier = await approveBlocks(EARLIER);
      const parOnly = await approveBlocks({ par: { coefficients: { spec: 2 } } });
      const ledOnly = await approveBlocks({ led: { coefficients: { spec: 2 } } });
      await approveBlocks(EARLIER);

      const stored = await readBack(earlier.id);

      expect(stored.blockSupersededAt).toEqual({ par: parOnly.validFrom, led: ledOnly.validFrom });
      expect(stored.supersededAt).toEqual(ledOnly.validFrom);
    });

    it("leaves another device's calibrations in force", async () => {
      const earlier = await approveBlocks(EARLIER);
      deviceId = (await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" })).id;
      await approveBlocks(EARLIER);

      expect((await readBack(earlier.id)).supersededAt).toBeNull();
    });
  });

  /**
   * A lock on the table stops an approval at its insert, so it stays in flight for as long as a
   * spec needs, holding whatever it took before that.
   */
  describe("two decisions on one device at once", () => {
    let blocker: ReturnType<typeof createSecondaryDatabase>;
    let observer: ReturnType<typeof createSecondaryDatabase>;
    let holding: Promise<void>;
    let letInsert: () => void;

    beforeEach(() => {
      blocker = createSecondaryDatabase();
      observer = createSecondaryDatabase();
    });

    afterEach(async () => {
      letInsert();
      await holding;
      await blocker.close();
      await observer.close();
    });

    /** Takes the table lock until `letInsert`, and answers with the backend that holds it. */
    const holdInserts = () =>
      new Promise<number>((resolve) => {
        const released = new Promise<void>((release) => {
          letInsert = () => release();
        });
        holding = blocker.database.transaction(async (tx) => {
          await tx.execute(sql`LOCK TABLE ${deviceCalibrations} IN SHARE MODE`);
          const [{ pid }] = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
          resolve(pid);
          await released;
        });
      });

    it("makes one of a device's first two approvals wait for the other", async () => {
      const run = await createComputedRun();
      const otherRun = await createComputedRun();
      const holderPid = await holdInserts();

      const approving = repository.approve(run.id, deviceId, APPLIED, userId);
      const approvingPid = await waitUntilBlockedBehind(observer.database, holderPid);
      const waiting = repository.approve(otherRun.id, deviceId, APPLIED, userId);
      await waitUntilBlockedBehind(observer.database, approvingPid);
      letInsert();

      const [first, second] = await Promise.all([approving, waiting]);
      assertSuccess(first);
      assertSuccess(second);
      const history = await repository.listCalibrationSummariesByDevice(deviceId);
      assertSuccess(history);
      expect(history.value.map(({ id, supersededAt }) => ({ id, supersededAt }))).toEqual([
        { id: second.value.id, supersededAt: null },
        { id: first.value.id, supersededAt: second.value.validFrom },
      ]);
    });

    it("makes a write report wait for an approval, and refuses it for what that replaced", async () => {
      const applied = await repository.approve(
        (await createComputedRun()).id,
        deviceId,
        APPLIED,
        userId,
      );
      assertSuccess(applied);
      const laterRun = await createComputedRun();
      const holderPid = await holdInserts();

      const approving = repository.approve(laterRun.id, deviceId, APPLIED, userId);
      const approvingPid = await waitUntilBlockedBehind(observer.database, holderPid);
      const reporting = repository.markWritten(
        applied.value.id,
        report({ par: { verified: true } }),
      );
      await waitUntilBlockedBehind(observer.database, approvingPid);
      letInsert();

      const [later, reported] = await Promise.all([approving, reporting]);
      assertSuccess(later);
      assertFailure(reported);
      expect(reported.error.code).toBe("CALIBRATION_SUPERSEDED");
    });
  });

  describe("write log", () => {
    const TWO_BLOCKS = {
      par: { coefficients: { spec: 1.19 } },
      led: { coefficients: { spec: 0.8 } },
    };

    const approveTwoBlocks = async () => {
      const run = await createComputedRun();
      const approved = await repository.approve(run.id, deviceId, TWO_BLOCKS, userId);
      assertSuccess(approved);
      return approved.value;
    };

    it("adds one entry per report with its person, serial and results", async () => {
      const approved = await approveTwoBlocks();

      const written = await repository.markWritten(
        approved.id,
        report(
          { par: { verified: true }, led: { verified: true } },
          { reportedSerial: "a4cf12aa93b0" },
        ),
      );
      assertSuccess(written);

      expect(written.value.writes).toHaveLength(1);
      expect(written.value.writes[0]).toMatchObject({
        reportedBy: userId,
        reportedSerial: "a4cf12aa93b0",
        results: { par: { verified: true }, led: { verified: true } },
      });
      expect(written.value.writes[0].reportedAt).toEqual(written.value.writtenToDeviceAt);
    });

    it("keeps each block's commands and replies on the write's entry, in order", async () => {
      const approved = await approveTwoBlocks();
      const exchanges = {
        par: [
          { command: "set_spec, 1.1900", reply: null },
          { command: "reboot", reply: "FW: MAC:A0B1C2D3E4F5\nFW: 1.1.3" },
        ],
        led: [
          { command: "set_act, 0.8000", reply: null, error: "Ambit refused set_act: range" },
          { command: "reboot", reply: "FW: MAC:A0B1C2D3E4F5\nFW: 1.1.3", cut: true },
        ],
      };

      const written = await repository.markWritten(
        approved.id,
        report({ par: { verified: true }, led: { verified: false } }, { exchanges }),
      );
      assertSuccess(written);

      const read = await repository.findCalibrationById(approved.id);
      assertSuccess(read);
      expect(read.value?.writes.map((write) => write.exchanges)).toEqual([exchanges]);
    });

    it("lists a device's calibrations as each one reads by its run, without each write's exchanges", async () => {
      const approved = await approveTwoBlocks();
      const written = await repository.markWritten(
        approved.id,
        report({ par: { verified: true }, led: { verified: false } }),
      );
      assertSuccess(written);

      const replacing = await createComputedRun();
      assertSuccess(await repository.approve(replacing.id, deviceId, APPLIED, userId));

      const summaries = await repository.listCalibrationSummariesByDevice(deviceId);
      assertSuccess(summaries);
      expect(summaries.value).toHaveLength(2);

      for (const { run: _run, ...summary } of summaries.value) {
        const whole = await repository.findCalibrationByRun(summary.runId);
        assertSuccess(whole);
        expect(summary).toEqual({
          ...whole.value,
          writes: whole.value?.writes.map(({ exchanges: _exchanges, ...write }) => write),
        });
      }
      expect(summaries.value[1].writes[0]).not.toHaveProperty("exchanges");
      expect(summaries.value[1].writes[0].reportedByName).toBe("Calibration Operator");
    });

    it("names who reported each write, and nobody on an entry that recorded no person", async () => {
      const approved = await approveTwoBlocks();
      const written = await repository.markWritten(
        approved.id,
        report({ par: { verified: true }, led: { verified: false } }),
      );
      assertSuccess(written);
      await testApp.database.insert(deviceCalibrationWrites).values({
        calibrationId: approved.id,
        writeId: crypto.randomUUID(),
        reportedBy: null,
        results: { led: { verified: true } },
      });

      const read = await repository.findCalibrationById(approved.id);
      assertSuccess(read);

      expect(written.value.writes.map((write) => write.reportedByName)).toEqual([
        "Calibration Operator",
      ]);
      expect(read.value?.writes.map((write) => write.reportedByName)).toEqual([
        "Calibration Operator",
        null,
      ]);
    });

    it("keeps a write whose reporter has no profile", async () => {
      const approved = await approveTwoBlocks();
      const reporter = await testApp.createTestUser({ createProfile: false });

      const written = await repository.markWritten(
        approved.id,
        report({ par: { verified: true } }, { reportedBy: reporter }),
      );
      assertSuccess(written);

      expect(written.value.writes).toHaveLength(1);
      expect(written.value.writes[0]).toMatchObject({
        reportedBy: reporter,
        reportedByName: "Unknown User",
      });
    });

    it("reads an entry logged before reports kept commands as missing, not as none sent", async () => {
      const approved = await approveTwoBlocks();
      await testApp.database.insert(deviceCalibrationWrites).values({
        calibrationId: approved.id,
        writeId: crypto.randomUUID(),
        reportedBy: null,
        results: { par: { verified: true } },
      });

      const read = await repository.findCalibrationById(approved.id);
      assertSuccess(read);
      expect(read.value?.writes.map((write) => write.exchanges)).toEqual([null]);
    });

    // A reader joining the log to the calibration on that time must find the entry.
    it("stores the written time as exactly the completing entry's time", async () => {
      const approved = await approveTwoBlocks();
      const written = await repository.markWritten(
        approved.id,
        report({
          par: { verified: true },
          led: { verified: true },
        }),
      );
      assertSuccess(written);

      const [row] = await testApp.database
        .select({
          isSameTime: sql<boolean>`${deviceCalibrationWrites.reportedAt} = ${deviceCalibrations.writtenToDeviceAt}`,
        })
        .from(deviceCalibrationWrites)
        .innerJoin(
          deviceCalibrations,
          eq(deviceCalibrations.id, deviceCalibrationWrites.calibrationId),
        )
        .where(eq(deviceCalibrations.id, approved.id));

      expect(row.isSameTime).toBe(true);
    });

    it("leaves a calibration unwritten until every applied block has verified", async () => {
      const approved = await approveTwoBlocks();

      const first = await repository.markWritten(
        approved.id,
        report({
          par: { verified: true },
          led: { verified: false, error: "readback was 1.0000, expected 0.8000" },
        }),
      );
      assertSuccess(first);
      expect(first.value.writtenToDeviceAt).toBeNull();
      expect(first.value.writtenSerial).toBeNull();
      expect(first.value.blockWrittenAt.led).toBeNull();

      const second = await repository.markWritten(
        approved.id,
        report({ led: { verified: true } }, { reportedSerial: "a4cf12aa93b0" }),
      );
      assertSuccess(second);

      const [firstReport, secondReport] = second.value.writes;
      expect(second.value.writes).toHaveLength(2);
      expect(second.value.writtenToDeviceAt).toEqual(secondReport.reportedAt);
      expect(second.value.writtenSerial).toBe("a4cf12aa93b0");
      expect(second.value.blockWrittenAt).toEqual({
        par: firstReport.reportedAt,
        led: secondReport.reportedAt,
      });
    });

    it("never moves the written time or serial once every block has verified", async () => {
      const approved = await approveTwoBlocks();
      const both = { par: { verified: true }, led: { verified: true } };

      const first = await repository.markWritten(
        approved.id,
        report(both, { reportedSerial: "a4cf12aa93b0" }),
      );
      assertSuccess(first);

      const failed = await repository.markWritten(
        approved.id,
        report({
          par: { verified: false, error: "timeout" },
        }),
      );
      assertSuccess(failed);
      const again = await repository.markWritten(
        approved.id,
        report(both, { reportedSerial: "A4:CF:12:AA:93:B0" }),
      );
      assertSuccess(again);

      expect(again.value.writes).toHaveLength(3);
      expect(again.value.writtenToDeviceAt).toEqual(first.value.writtenToDeviceAt);
      expect(again.value.writtenSerial).toBe("a4cf12aa93b0");
      expect(again.value.blockWrittenAt).toEqual(first.value.blockWrittenAt);
    });

    // An approval can supersede the row after it was read and before it is locked.
    it("refuses a report on a calibration superseded before the row was locked", async () => {
      const approved = await approveTwoBlocks();
      await approveTwoBlocks();

      const result = await repository.markWritten(
        approved.id,
        report({
          par: { verified: true },
          led: { verified: true },
        }),
      );

      assertFailure(result);
      const stored = await repository.findCalibrationById(approved.id);
      assertSuccess(stored);
      expect(result.error.code).toBe("CALIBRATION_SUPERSEDED");
      expect(result.error.statusCode).toBe(StatusCodes.CONFLICT);
      expect(result.error.details).toEqual({
        supersededAt: stored.value?.supersededAt?.toISOString(),
      });
      expect(stored.value?.writes).toEqual([]);
      expect(stored.value?.writtenToDeviceAt).toBeNull();
    });

    // A write's check readings arrive in a later report of the same write.
    it("logs a write and its check as one entry, and a later write as its own", async () => {
      const approved = await approveTwoBlocks();
      const both = { par: { verified: true }, led: { verified: true } };
      const firstWrite = report(both);

      const written = await repository.markWritten(approved.id, firstWrite);
      assertSuccess(written);
      const checked = await repository.markWritten(
        approved.id,
        report(both, {
          writeId: firstWrite.writeId,
          verification: { par_check: [{ par: 402.9 }] },
        }),
      );
      assertSuccess(checked);

      expect(checked.value.writes).toEqual(written.value.writes);
      expect(checked.value.verification).toEqual({ par_check: [{ par: 402.9 }] });
      expect(checked.value.writtenToDeviceAt).toEqual(written.value.writtenToDeviceAt);

      const again = await repository.markWritten(approved.id, report(both));
      assertSuccess(again);

      expect(again.value.writes).toHaveLength(2);
      expect(again.value.writes[0]).toEqual(written.value.writes[0]);
    });

    // A response lost on its way back gets the same report sent again.
    it("logs one entry for a write reported twice", async () => {
      const approved = await approveTwoBlocks();
      const write = report({ par: { verified: true }, led: { verified: false } });

      const first = await repository.markWritten(approved.id, write);
      assertSuccess(first);
      const repeated = await repository.markWritten(approved.id, {
        ...write,
        writeResults: { par: { verified: true }, led: { verified: true } },
        exchanges: { par: [{ command: "set_spec, 1.1900", reply: "other" }] },
        reportedSerial: "a4cf12aa93b0",
      });
      assertSuccess(repeated);

      expect(repeated.value.writes).toEqual(first.value.writes);
      expect(repeated.value.writtenToDeviceAt).toBeNull();
    });

    // Whether a report carries check readings says nothing about which write it reports.
    it("logs a new write whose only report carries its check, and completes the write", async () => {
      const approved = await approveTwoBlocks();
      const failed = await repository.markWritten(
        approved.id,
        report({ par: { verified: true }, led: { verified: false, error: "timeout" } }),
      );
      assertSuccess(failed);

      const rewritten = await repository.markWritten(
        approved.id,
        report(
          { par: { verified: true }, led: { verified: true } },
          { verification: { par_check: [{ par: 402.9 }] }, reportedSerial: "a4cf12aa93b0" },
        ),
      );
      assertSuccess(rewritten);

      expect(rewritten.value.writes).toHaveLength(2);
      expect(rewritten.value.writtenToDeviceAt).toEqual(rewritten.value.writes[1].reportedAt);
      expect(rewritten.value.writtenSerial).toBe("a4cf12aa93b0");
      expect(rewritten.value.blockWrittenAt.led).toEqual(rewritten.value.writes[1].reportedAt);
    });

    it("logs a first report that already carries the check's readings", async () => {
      const approved = await approveTwoBlocks();

      const written = await repository.markWritten(
        approved.id,
        report(
          { par: { verified: true }, led: { verified: true } },
          { verification: { par_check: [{ par: 402.9 }] } },
        ),
      );
      assertSuccess(written);

      expect(written.value.writes).toHaveLength(1);
      expect(written.value.writtenToDeviceAt).toEqual(written.value.writes[0].reportedAt);
    });

    it("keeps a superseded calibration's entries", async () => {
      const approved = await approveTwoBlocks();
      const written = await repository.markWritten(
        approved.id,
        report({
          par: { verified: true },
          led: { verified: true },
        }),
      );
      assertSuccess(written);

      await approveTwoBlocks();

      const superseded = await repository.findCalibrationById(approved.id);
      assertSuccess(superseded);
      expect(superseded.value?.supersededAt).not.toBeNull();
      expect(superseded.value?.writes).toEqual(written.value.writes);

      const history = await repository.listCalibrationSummariesByDevice(deviceId);
      assertSuccess(history);
      expect(history.value.find((row) => row.id === approved.id)?.writes).toEqual(
        written.value.writes.map(({ exchanges: _exchanges, ...write }) => write),
      );
    });
  });
});
