import { StatusCodes } from "http-status-codes";

import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { calibrationDefinitions, eq, iotDevices } from "@repo/database";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { ApproveCalibrationRunUseCase } from "../approve-calibration-run/approve-calibration-run";
import { ReportDeviceCalibrationWriteUseCase } from "./report-device-calibration-write";

const PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  steps: [
    {
      kind: "read",
      series: "par_sweep",
      read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
    },
  ],
  verify: [
    {
      kind: "read",
      series: "par_check",
      read: [
        { instrument: "dut", command: "par", as: "par" },
        { instrument: "dut", command: "par_ref", as: "par_ref" },
      ],
    },
  ],
};

const RENAMED_CHECK: CaptureProcedure = {
  ...PROCEDURE,
  verify: [
    {
      kind: "read",
      series: "par_verify",
      read: [{ instrument: "dut", command: "par", as: "par" }],
    },
  ],
};

describe("ReportDeviceCalibrationWriteUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ReportDeviceCalibrationWriteUseCase;
  let userId: string;
  let calibrationId: string;
  let deviceId: string;
  let definitionId: string;
  let definitionVersionId: string;
  let deviceSerial: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(ReportDeviceCalibrationWriteUseCase);

    const device = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "minipar",
      serialNumber: "A4:CF:12:AA:93:B0",
    });
    deviceId = device.id;
    deviceSerial = device.serialNumber;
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

    const runRepository = testApp.module.get(IotCalibrationRunRepository);
    const run = await runRepository.create({
      definitionId,
      definitionVersionId,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
    });
    assertSuccess(run);
    const computed = await runRepository.saveResult(run.value.id, {
      status: "computed",
      blocks: { par: { status: "computed", coefficients: { spec: 1.19 } } },
    });
    assertSuccess(computed);

    const approved = await testApp.module
      .get(ApproveCalibrationRunUseCase)
      .execute(run.value.id, userId);
    assertSuccess(approved);
    calibrationId = approved.value.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("records a verified write against the applied row", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.writtenToDeviceAt).not.toBeNull();
    expect(result.value.writeResults).toEqual({ par: { verified: true } });
    expect(result.value.writes.map((write) => write.reportedBy)).toEqual([userId]);
  });

  it("keeps each block's commands and replies on the write's entry", async () => {
    const exchanges = {
      par: [
        { command: "cal_par_slope,0.96", reply: "0.96" },
        { command: "get_cal_par", reply: null },
      ],
    };
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        writeResults: { par: { verified: false, error: "Timeout waiting for reply" } },
        exchanges,
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.writes.map((write) => write.exchanges)).toEqual([exchanges]);
  });

  // Two units of one family on a bench: the write must land on the one this record names.
  it("refuses a write the wrong unit took", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        reportedSerial: "a4cf12aa93b1",
      },
      userId,
    );

    assertFailure(result);
    expect(result.error.message).toContain("reports serial");
    expect(result.error.message).toContain(deviceSerial);
    expect(result.error.code).toBe("UNIT_MISMATCH");
    expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
    expect(result.error.details).toEqual({ deviceSerial, reportedSerial: "a4cf12aa93b1" });

    const stored = await testApp.module
      .get(IotCalibrationRunRepository)
      .findCalibrationById(calibrationId);
    assertSuccess(stored);
    expect(stored.value?.writtenToDeviceAt).toBeNull();
    expect(stored.value?.writtenSerial).toBeNull();
    expect(stored.value?.writes).toEqual([]);
  });

  it("accepts the unit's own identifier however its separators were written", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        reportedSerial: "a4cf12aa93b0",
      },
      userId,
    );

    assertSuccess(result);
  });

  describe("a MultispeQ registered under its full Bluetooth address", () => {
    const write = (reportedSerial: string) =>
      useCase.execute(
        {
          calibrationId,
          writeId: crypto.randomUUID(),
          exchanges: {},
          writeResults: { par: { verified: true } },
          reportedSerial,
        },
        userId,
      );

    beforeEach(async () => {
      await testApp.database
        .update(iotDevices)
        .set({ deviceType: "multispeq", serialNumber: "A0:B1:C2:D3:E4:F5" })
        .where(eq(iotDevices.id, deviceId));
    });

    it.each(["a0:b1:c2:d3", "c2:d3:e4:f5"])(
      "accepts the four bytes %s it reports, at either end of its address",
      async (reportedSerial) => {
        assertSuccess(await write(reportedSerial));
      },
    );

    it("refuses four bytes that fit neither end with UNIT_MISMATCH", async () => {
      const result = await write("b1:c2:d3:e4");

      assertFailure(result);
      expect(result.error.code).toBe("UNIT_MISMATCH");
    });
  });

  // Typed before a MiniPAR reported its MAC, so nothing the unit reports can be held against it.
  it("records the MAC of a unit whose MiniPAR is registered under a serial that is not one", async () => {
    await testApp.database
      .update(iotDevices)
      .set({ serialNumber: "MP-07" })
      .where(eq(iotDevices.id, deviceId));

    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        reportedSerial: "A4:CF:12:6B:3E:01",
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.writtenSerial).toBe("A4:CF:12:6B:3E:01");
    expect(result.value.writes.map((write) => write.reportedSerial)).toEqual(["A4:CF:12:6B:3E:01"]);
  });

  it("stores the serial the written unit reported", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        reportedSerial: "a4cf12aa93b0",
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.writtenSerial).toBe("a4cf12aa93b0");
  });

  it("stores no serial for a unit that reported none", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.writtenSerial).toBeNull();
  });

  // A readback mismatch rolls the gain back at the bench; the record has to be
  // able to say a block was written and did not stick.
  it("records a failed write with its error", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: false, error: "readback was 1.0000, expected 1.1900" } },
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.writeResults?.par.verified).toBe(false);
    expect(result.value.writeResults?.par.error).toContain("readback");
    expect(result.value.writtenToDeviceAt).toBeNull();
  });

  // The device's state after the write belongs on the run beside the state it
  // was created with, so a later reader sees both ends of the session.
  it("stores the reported post-write device state on the run", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        postInfo: { helloReply: "MiniPAR 1.03 cal_par_slope=1.19" },
      },
      userId,
    );

    assertSuccess(result);
    const run = await testApp.module.get(IotCalibrationRunRepository).findById(result.value.runId);
    assertSuccess(run);
    expect(run.value?.postInfo).toEqual({ helloReply: "MiniPAR 1.03 cal_par_slope=1.19" });
  });

  // The check the procedure runs after the write is the evidence the new
  // coefficients behave; it belongs on the applied row they describe.
  it("stores the verify phase's readings on the applied row", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        verification: { par_check: [{ par: 402.9, par_ref: 402.2 }] },
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.verification).toEqual({ par_check: [{ par: 402.9, par_ref: 402.2 }] });
  });

  it("leaves the verification null when the report carries none", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.verification).toBeNull();
  });

  // The write is reported as soon as it lands and again once the check is done, so
  // the latest report decides what is on record while the write time stays put.
  it("lets a later report replace the check without moving the write time", async () => {
    const writeId = crypto.randomUUID();
    const first = await useCase.execute(
      { calibrationId, writeId, writeResults: { par: { verified: true } }, exchanges: {} },
      userId,
    );
    assertSuccess(first);

    const checked = await useCase.execute(
      {
        calibrationId,
        writeId,
        writeResults: { par: { verified: true } },
        exchanges: {},
        verification: { par_check: [{ par: 402.9 }] },
      },
      userId,
    );
    assertSuccess(checked);

    expect(checked.value.verification).toEqual({ par_check: [{ par: 402.9 }] });
    expect(checked.value.writtenToDeviceAt).toEqual(first.value.writtenToDeviceAt);
    expect(checked.value.writes).toEqual(first.value.writes);
  });

  it("refuses a verification naming a series the verify phase does not produce", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        verification: { par_sweep: [{ par_raw: 1 }] },
      },
      userId,
    );

    assertFailure(result);
    expect(result.error.message).toContain("par_sweep");
  });

  // The unit was written by version 1, so version 1's verify phase is the check it ran,
  // whatever a later version calls its series.
  it("checks the verification against the version the run ran", async () => {
    const definitions = testApp.module.get(IotCalibrationDefinitionRepository);
    assertSuccess(await definitions.openDraft(definitionId));
    assertSuccess(await definitions.update(definitionId, { captureProcedure: RENAMED_CHECK }));
    await testApp.releaseCalibrationDefinition(definitionId, userId);
    assertSuccess(await definitions.openDraft(definitionId));

    const ranCheck = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        verification: { par_check: [{ par: 402.9, par_ref: 402.2 }] },
      },
      userId,
    );
    const newerCheck = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        verification: { par_verify: [{ par: 402.9 }] },
      },
      userId,
    );

    assertSuccess(ranCheck);
    assertFailure(newerCheck);
    expect(newerCheck.error.message).toContain("par_verify");
  });

  // The verify phase retakes readings exactly as the capture phase does. Refusing the
  // companion series loses the whole report, and with it the record that coefficients
  // reached the device.
  it("accepts a check reading the operator took again", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
        verification: {
          par_check: [{ par: 200, par_ref: 200 }],
          par_check_retaken: [{ par: 13.7, par_ref: 200 }],
        },
      },
      userId,
    );

    assertSuccess(result);
  });

  // The device runs on the approval that replaced this one, so nothing more is written from it.
  it("refuses a report on a calibration a later approval superseded", async () => {
    const runRepository = testApp.module.get(IotCalibrationRunRepository);
    const next = await runRepository.create({
      definitionId,
      definitionVersionId,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "running",
    });
    assertSuccess(next);
    assertSuccess(
      await runRepository.saveResult(next.value.id, {
        status: "computed",
        blocks: { par: { status: "computed", coefficients: { spec: 1.2 } } },
      }),
    );
    assertSuccess(
      await testApp.module.get(ApproveCalibrationRunUseCase).execute(next.value.id, userId),
    );

    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { led: { verified: true } },
        reportedSerial: "a4cf12aa93b1",
      },
      userId,
    );

    assertFailure(result);
    const stored = await runRepository.findCalibrationById(calibrationId);
    assertSuccess(stored);
    expect(result.error.code).toBe("CALIBRATION_SUPERSEDED");
    expect(result.error.statusCode).toBe(StatusCodes.CONFLICT);
    expect(result.error.details).toEqual({
      supersededAt: stored.value?.supersededAt?.toISOString(),
    });
    expect(stored.value?.writes).toEqual([]);
    expect(stored.value?.writtenToDeviceAt).toBeNull();
  });

  it("refuses results naming a block this calibration did not apply", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { led: { verified: true } },
      },
      userId,
    );

    assertFailure(result);
    expect(result.error.message).toContain("did not apply");
  });

  it("refuses commands for a block this calibration did not apply", async () => {
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        writeResults: { par: { verified: true } },
        exchanges: { led: [{ command: "set_act, 0.2412", reply: null }] },
      },
      userId,
    );

    assertFailure(result);
    expect(result.error.message).toContain("did not apply: led");
  });

  it("refuses a caller without manage rights on the device", async () => {
    const outsider = await testApp.createTestUser({ name: "Otto Outsider" });
    const result = await useCase.execute(
      {
        calibrationId,
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
      },
      outsider,
    );

    assertFailure(result);
    expect(result.error.statusCode).toBe(403);
  });

  // A write is checked against the calibration's procedure, so recording one needs read on
  // it as well as manage on the device, for the first report and the verification alike.
  describe("from someone with Can edit on the device", () => {
    let grantee: string;

    beforeEach(async () => {
      grantee = await testApp.createTestUser({ name: "Cora Colleague" });
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: deviceId,
        granteeType: "user",
        granteeId: grantee,
        role: "admin",
      });
      await testApp.database
        .update(calibrationDefinitions)
        .set({ visibility: "private" })
        .where(eq(calibrationDefinitions.id, definitionId));
    });

    it.each([
      ["the write", {}],
      ["the verification", { verification: { par_check: [{ par: 402.9, par_ref: 402.2 }] } }],
    ])(
      "refuses %s while they cannot read the private calibration, and leaves it unwritten",
      async (_report, extra) => {
        const result = await useCase.execute(
          {
            calibrationId,
            writeId: crypto.randomUUID(),
            exchanges: {},
            writeResults: { par: { verified: true } },
            ...extra,
          },
          grantee,
        );

        assertFailure(result);
        expect(result.error.statusCode).toBe(403);
        const stored = await testApp.module
          .get(IotCalibrationRunRepository)
          .findCalibrationById(calibrationId);
        assertSuccess(stored);
        expect(stored.value).toMatchObject({ writtenToDeviceAt: null, verification: null });
      },
    );

    it("records the write once the calibration is shared with them", async () => {
      await testApp.addResourceGrant({
        resourceType: "calibration_definition",
        resourceId: definitionId,
        granteeType: "user",
        granteeId: grantee,
        role: "viewer",
      });

      const result = await useCase.execute(
        {
          calibrationId,
          writeId: crypto.randomUUID(),
          exchanges: {},
          writeResults: { par: { verified: true } },
        },
        grantee,
      );

      assertSuccess(result);
      expect(result.value.writtenToDeviceAt).not.toBeNull();
    });
  });

  describe("a MultispeQ's SPAD write", () => {
    const SPAD_EXCHANGES = {
      spad: [
        { command: "set_spad_offset+-40+", reply: null },
        { command: "set_spad_scale+85.1235+", reply: null },
        { command: "set_spad_yint+-1.07+", reply: null },
        { command: "setCalTime+5+", reply: null },
        { command: "print_memory", reply: null },
      ],
    };
    let spadCalibrationId: string;

    beforeEach(async () => {
      const multispeq = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "multispeq",
        serialNumber: "0A:1B:2C:3D:4E:5F",
      });
      const definition = await testApp.module.get(IotCalibrationDefinitionRepository).create(
        {
          family: "multispeq",
          name: `SPAD calibration ${crypto.randomUUID()}`,
          description: null,
          captureProcedure: PROCEDURE,
          script: "submit({})",
          outputSchema: {
            blocks: {
              spad: {
                offset: { type: "number" },
                scale: { type: "number" },
                yint: { type: "number" },
              },
            },
          },
          minFirmwareVersion: null,
        },
        userId,
      );
      assertSuccess(definition);
      const versionId = await testApp.releaseCalibrationDefinition(definition.value[0].id, userId);

      const runRepository = testApp.module.get(IotCalibrationRunRepository);
      const run = await runRepository.create({
        definitionId: definition.value[0].id,
        definitionVersionId: versionId,
        deviceId: multispeq.id,
        requestedBy: userId,
        inputSource: "bench_wizard",
        status: "running",
      });
      assertSuccess(run);
      assertSuccess(
        await runRepository.saveResult(run.value.id, {
          status: "computed",
          blocks: {
            spad: {
              status: "computed",
              coefficients: { offset: -40, scale: 85.1235, yint: -1.07 },
            },
          },
        }),
      );
      const approved = await testApp.module
        .get(ApproveCalibrationRunUseCase)
        .execute(run.value.id, userId);
      assertSuccess(approved);
      spadCalibrationId = approved.value.id;
    });

    const reportSpad = (overrides: Record<string, unknown>) =>
      useCase.execute(
        {
          calibrationId: spadCalibrationId,
          writeId: crypto.randomUUID(),
          exchanges: SPAD_EXCHANGES,
          writeResults: { spad: { verified: true } },
          ...overrides,
        },
        userId,
      );

    it("records a write the unit took when it reports either end of its address", async () => {
      const first = await reportSpad({ reportedSerial: "0a:1b:2c:3d" });
      assertSuccess(first);
      expect(first.value.writtenToDeviceAt).not.toBeNull();

      assertSuccess(await reportSpad({ reportedSerial: "2c:3d:4e:5f" }));
    });

    it("refuses a write by a unit whose four bytes fit neither end, and stores nothing", async () => {
      const result = await reportSpad({ reportedSerial: "1b:2c:3d:4e" });

      assertFailure(result);
      expect(result.error.code).toBe("UNIT_MISMATCH");
      const stored = await testApp.module
        .get(IotCalibrationRunRepository)
        .findCalibrationById(spadCalibrationId);
      assertSuccess(stored);
      expect(stored.value?.writtenToDeviceAt).toBeNull();
      expect(stored.value?.writes).toEqual([]);
    });

    // The setters went out, but the memory print holds another value: not a completed write.
    it("records a write the memory print disagreed with as not completed", async () => {
      const result = await reportSpad({
        reportedSerial: "0a:1b:2c:3d",
        writeResults: {
          spad: {
            verified: false,
            error: 'Device holds 70 for "spad.scale" after writing 85.1235',
          },
        },
      });

      assertSuccess(result);
      expect(result.value.writtenToDeviceAt).toBeNull();
      expect(result.value.writeResults?.spad.verified).toBe(false);
      expect(result.value.writes.map((write) => write.exchanges)).toEqual([SPAD_EXCHANGES]);
    });
  });

  it("reports a missing calibration rather than failing opaquely", async () => {
    const result = await useCase.execute(
      {
        calibrationId: crypto.randomUUID(),
        writeId: crypto.randomUUID(),
        exchanges: {},
        writeResults: { par: { verified: true } },
      },
      userId,
    );

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});
