import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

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
  ) => {
    const run = await runRepository.create({
      definitionId,
      definitionVersionId,
      deviceId,
      requestedBy: userId,
      inputSource: "bench_wizard",
      // The only status the repository is ever asked to approve; the use case refuses
      // anything else, and approve() now re-asserts it inside its transaction.
      status: "computed",
    });
    assertSuccess(run);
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
});
