import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { outdatedCalibrationBlocks } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { FirmwareRange } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { calibrationDefinitionVersions, calibrationRuns, eq } from "@repo/database";

import { formatDates } from "../../../../common/utils/date-formatter";
import { assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { GetActiveDeviceCalibrationUseCase } from "./get-active-device-calibration";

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

describe("GetActiveDeviceCalibrationUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetActiveDeviceCalibrationUseCase;
  let runRepository: IotCalibrationRunRepository;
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
    useCase = testApp.module.get(GetActiveDeviceCalibrationUseCase);
    runRepository = testApp.module.get(IotCalibrationRunRepository);

    deviceId = (await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" })).id;

    const definition = await testApp.module.get(IotCalibrationDefinitionRepository).create(
      {
        family: "minipar",
        name: `PAR calibration ${crypto.randomUUID()}`,
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: { blocks: { par: { spec: { type: "number" } } } },
        minFirmwareVersion: null,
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

  const approveRun = async (
    blocks: Record<string, { coefficients: Record<string, number | number[]> }>,
    ran: {
      versionId?: string | null;
      firmwareVersion?: string;
      inputSource?: "bench_wizard" | "external_bench";
      ranAt?: Date;
    } = {},
  ) => {
    const run = await runRepository.create({
      definitionId,
      definitionVersionId: ran.versionId === undefined ? definitionVersionId : ran.versionId,
      deviceId,
      requestedBy: userId,
      inputSource: ran.inputSource ?? "bench_wizard",
      firmwareVersion: ran.firmwareVersion,
      // The only status the repository is ever asked to approve; the use case refuses
      // anything else, and approve() now re-asserts it inside its transaction.
      status: "computed",
    });
    assertSuccess(run);
    if (ran.ranAt !== undefined) {
      await testApp.database
        .update(calibrationRuns)
        .set({ createdAt: ran.ranAt })
        .where(eq(calibrationRuns.id, run.value.id));
    }
    const approved = await runRepository.approve(run.value.id, deviceId, blocks, userId);
    assertSuccess(approved);
    return approved.value.id;
  };

  it("returns null for a device that was never calibrated", async () => {
    const result = await useCase.execute(deviceId);
    assertSuccess(result);
    expect(result.value).toBeNull();
  });

  it("returns the newest value of a block, not a superseded one", async () => {
    await approveRun({ par: { coefficients: { spec: 1.19 } } });
    const newest = await approveRun({ par: { coefficients: { spec: 1.21 } } });

    const result = await useCase.execute(deviceId);

    assertSuccess(result);
    expect(result.value?.blocks.par.coefficients).toEqual({ spec: 1.21 });
    expect(result.value?.blocks.par.calibrationId).toBe(newest);
  });

  // Two bench procedures can calibrate different parts of the same device. Reading only
  // the newest approval would report that re-running one of them had erased the other.
  it("keeps a block a later session did not produce", async () => {
    await approveRun({
      par: { coefficients: { slope: 0.96 } },
      spec: { coefficients: { channel_coefficients: [1, 2, 3] } },
    });
    const parOnly = await approveRun({ par: { coefficients: { slope: 0.99 } } });

    const result = await useCase.execute(deviceId);

    assertSuccess(result);
    expect(Object.keys(result.value?.blocks ?? {}).sort()).toEqual(["par", "spec"]);
    expect(result.value?.blocks.par.coefficients).toEqual({ slope: 0.99 });
    expect(result.value?.blocks.par.calibrationId).toBe(parOnly);
    // The spectral numbers are still on the device, and still from the session that set them.
    expect(result.value?.blocks.spec.coefficients).toEqual({ channel_coefficients: [1, 2, 3] });
    expect(result.value?.blocks.spec.calibrationId).not.toBe(parOnly);
  });

  it("gives each block the time its own write was confirmed", async () => {
    const calibrationId = await approveRun({
      par: { coefficients: { slope: 0.96 } },
      led: { coefficients: { act: 0.24 } },
    });
    const written = await runRepository.markWritten(calibrationId, {
      writeId: crypto.randomUUID(),
      reportedBy: userId,
      // What is in force reads the verdicts only, whatever the exchanges hold.
      exchanges: {
        par: [{ command: "cal_par_slope,0.96", reply: "0.96" }],
        led: [{ command: "set_act, 0.2400", reply: null, error: "Ambit refused set_act: range" }],
      },
      writeResults: {
        par: { verified: true },
        led: { verified: false, error: "readback disagreed" },
      },
    });
    assertSuccess(written);

    const result = await useCase.execute(deviceId);

    assertSuccess(result);
    expect(result.value?.blocks.par.writtenToDeviceAt).toEqual(written.value.writes[0].reportedAt);
    expect(result.value?.blocks.par.writeResult).toEqual({ verified: true });
    expect(result.value?.blocks.led.writtenToDeviceAt).toBeNull();
    expect(result.value?.blocks.led.writeResult).toEqual({
      verified: false,
      error: "readback disagreed",
    });
  });

  // A superseded calibration is never written again, so a block still in force from it
  // must keep the write it had.
  it("keeps the write of a block in force from a superseded calibration", async () => {
    const older = await approveRun({
      par: { coefficients: { slope: 0.96 } },
      spec: { coefficients: { channel_coefficients: [1, 2, 3] } },
    });
    const written = await runRepository.markWritten(older, {
      writeId: crypto.randomUUID(),
      reportedBy: userId,
      exchanges: {},
      writeResults: { par: { verified: true }, spec: { verified: false } },
    });
    assertSuccess(written);
    const specOnly = await approveRun({ spec: { coefficients: { channel_coefficients: [4, 5] } } });

    const result = await useCase.execute(deviceId);

    assertSuccess(result);
    expect(result.value?.blocks.par.calibrationId).toBe(older);
    expect(result.value?.blocks.par.writtenToDeviceAt).toEqual(written.value.writes[0].reportedAt);
    expect(result.value?.blocks.par.writeResult).toEqual({ verified: true });
    expect(result.value?.blocks.spec.calibrationId).toBe(specOnly);
    expect(result.value?.blocks.spec.writtenToDeviceAt).toBeNull();
    expect(result.value?.blocks.spec.writeResult).toBeNull();
  });

  describe("the firmware each calibration was made for", () => {
    const PAR = { par: { coefficients: { slope: 0.96 } } };
    const TO_1_05: FirmwareRange = { minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" };
    const FROM_1_06: FirmwareRange = { minFirmwareVersion: "1.06", maxFirmwareVersion: null };

    const releaseFor = async (version: number, range: FirmwareRange) => {
      const [release] = await testApp.database
        .insert(calibrationDefinitionVersions)
        .values({
          definitionId,
          version,
          captureProcedure: PROCEDURE,
          script: "submit({})",
          outputSchema: { blocks: { par: { spec: { type: "number" } } } },
          ...range,
          createdBy: userId,
        })
        .returning();
      return release.id;
    };

    const markVerified = async (calibrationId: string) => {
      const written = await runRepository.markWritten(calibrationId, {
        writeId: crypto.randomUUID(),
        reportedBy: userId,
        exchanges: {},
        writeResults: { par: { verified: true } },
      });
      assertSuccess(written);
    };

    const readActive = async () => {
      const result = await useCase.execute(deviceId);
      assertSuccess(result);
      if (result.value === null) {
        throw new Error("The device has no calibration in force");
      }
      return result.value;
    };

    it("names the range of the version the run relied on, and nothing on the unit before a write", async () => {
      const ranAt = new Date("2026-12-01T10:00:00.000Z");
      await approveRun(PAR, {
        versionId: await releaseFor(2, TO_1_05),
        firmwareVersion: "1.05",
        ranAt,
      });

      const { blocks } = await readActive();

      expect(blocks.par.firmwareRange).toEqual({ ...TO_1_05, provenAt: ranAt });
      expect(blocks.par.onDevice).toBeNull();
    });

    it("keeps the earlier calibration on the unit until the newer one is written and verified", async () => {
      const older = await approveRun(PAR, {
        versionId: await releaseFor(2, TO_1_05),
        firmwareVersion: "1.05",
      });
      await markVerified(older);
      const newer = await approveRun(PAR, {
        versionId: await releaseFor(3, FROM_1_06),
        firmwareVersion: "1.06",
      });

      const unwritten = await readActive();
      expect(unwritten.blocks.par.calibrationId).toBe(newer);
      expect(unwritten.blocks.par.firmwareRange).toMatchObject(FROM_1_06);
      expect(unwritten.blocks.par.onDevice).toMatchObject({
        calibrationId: older,
        firmwareRange: TO_1_05,
      });

      await markVerified(newer);
      const written = await readActive();
      expect(written.blocks.par.onDevice).toMatchObject({
        calibrationId: newer,
        firmwareRange: FROM_1_06,
      });
    });

    it.each([
      ["a run that recorded no version", { versionId: null, firmwareVersion: "1.05" }],
      ["a bench tool's run that named no firmware", { inputSource: "external_bench" as const }],
      [
        "a bench tool's run on firmware its version does not apply to",
        { inputSource: "external_bench" as const, firmwareVersion: "1.06" },
      ],
      ["a run on a build without a version number", { firmwareVersion: "g2a76435-dirty" }],
    ])("names no range for %s", async (_case, ran) => {
      await approveRun(PAR, { versionId: await releaseFor(2, TO_1_05), ...ran });

      const { blocks } = await readActive();

      expect(blocks.par.firmwareRange).toBeNull();
    });

    it("names the range for a bench tool's run on firmware the version applies to", async () => {
      await approveRun(PAR, {
        versionId: await releaseFor(2, TO_1_05),
        inputSource: "external_bench",
        firmwareVersion: "1.04",
      });

      expect((await readActive()).blocks.par.firmwareRange).toMatchObject(TO_1_05);
    });

    it("gives the firmware the unit named in its newest run, whichever run was approved last", async () => {
      const newestAt = new Date("2026-12-02T10:00:00.000Z");
      await approveRun(PAR, { firmwareVersion: "1.06", ranAt: newestAt });
      await approveRun(PAR, {
        firmwareVersion: "1.05",
        ranAt: new Date("2026-12-01T10:00:00.000Z"),
      });

      expect((await readActive()).benchFirmware).toEqual({ version: "1.06", reportedAt: newestAt });
    });

    // A bench tool can hand in a session from months ago, so its date says nothing.
    it("takes no firmware from a bench tool's run", async () => {
      await approveRun(PAR, { inputSource: "external_bench", firmwareVersion: "1.04" });

      expect((await readActive()).benchFirmware).toBeNull();
    });

    // The last thing seen on the unit stays the flash: a bench tool moved it on after that.
    it("marks a flashed device until an approved calibration for its firmware is verified on it", async () => {
      const flashedAt = "2026-12-02T10:00:00.000Z";
      const needed = async () =>
        outdatedCalibrationBlocks(formatDates(await readActive()), "1.06", flashedAt);

      const older = await approveRun(PAR, {
        versionId: await releaseFor(2, TO_1_05),
        firmwareVersion: "1.05",
        ranAt: new Date("2026-12-01T10:00:00.000Z"),
      });
      await markVerified(older);
      expect(await needed()).toMatchObject([{ name: "par", isLastVerified: false }]);

      const newer = await approveRun(PAR, {
        versionId: await releaseFor(3, { minFirmwareVersion: "1.07", maxFirmwareVersion: null }),
        inputSource: "external_bench",
        firmwareVersion: "1.07",
        ranAt: new Date("2026-12-03T10:00:00.000Z"),
      });
      expect(await needed()).toMatchObject([
        { name: "par", isLastVerified: true, isWriteEnough: true },
      ]);

      await markVerified(newer);
      expect(await needed()).toEqual([]);
    });

    it("offers the write of a block an approval of another block left in force, and takes it", async () => {
      const seenAt = "2026-12-04T10:00:00.000Z";
      const needed = async () =>
        outdatedCalibrationBlocks(formatDates(await readActive()), "1.06", seenAt);
      const ranAt = new Date("2026-12-01T10:00:00.000Z");

      const old = { versionId: await releaseFor(2, TO_1_05), firmwareVersion: "1.05", ranAt };
      await markVerified(await approveRun(PAR, old));
      const current = { versionId: await releaseFor(3, FROM_1_06), firmwareVersion: "1.06", ranAt };
      const waiting = await approveRun(PAR, current);
      await approveRun({ led: { coefficients: { gain: 0.8 } } }, current);

      expect(await needed()).toMatchObject([
        { name: "par", isLastVerified: true, isWriteEnough: true },
      ]);

      await markVerified(waiting);
      expect(await needed()).toEqual([]);
    });

    it("reads a device with many calibrations in two queries", async () => {
      const versionId = await releaseFor(2, TO_1_05);
      for (let count = 0; count < 5; count++) {
        await markVerified(await approveRun(PAR, { versionId, firmwareVersion: "1.05" }));
      }
      const select = vi.spyOn(testApp.database, "select");

      await readActive();

      expect(select).toHaveBeenCalledTimes(2);
      select.mockRestore();
    });
  });
});
