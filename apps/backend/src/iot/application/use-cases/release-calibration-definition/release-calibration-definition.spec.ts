import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CalibrationOutputSchema } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { ReleaseCalibrationDefinitionUseCase } from "./release-calibration-definition";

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

const OUTPUT_SCHEMA: CalibrationOutputSchema = { blocks: { par: { spec: { type: "number" } } } };

describe("ReleaseCalibrationDefinitionUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ReleaseCalibrationDefinitionUseCase;
  let definitionRepository: IotCalibrationDefinitionRepository;
  let userId: string;
  let definitionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    useCase = testApp.module.get(ReleaseCalibrationDefinitionUseCase);
    definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);

    const definition = await definitionRepository.create(
      {
        family: "minipar",
        name: "PAR bench calibration",
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: OUTPUT_SCHEMA,
        minFirmwareVersion: "1.03",
        maxFirmwareVersion: "1.05",
      },
      userId,
    );
    assertSuccess(definition);
    definitionId = definition.value[0].id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  // A lab may release a calibration it has proven elsewhere, so no test run is needed first.
  it("copies the draft into version 1 with who released it, without a test run", async () => {
    const released = await useCase.execute(definitionId, userId);

    assertSuccess(released);
    expect(released.value).toMatchObject({
      definitionId,
      version: 1,
      captureProcedure: PROCEDURE,
      script: "submit({})",
      outputSchema: OUTPUT_SCHEMA,
      minFirmwareVersion: "1.03",
      maxFirmwareVersion: "1.05",
      createdBy: userId,
    });
    expect(released.value.createdAt).toBeInstanceOf(Date);

    const current = await definitionRepository.findCurrentRelease(definitionId);
    assertSuccess(current);
    expect(current.value?.id).toBe(released.value.id);
  });

  it("leaves the draft's test runs as they were", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" });
    const run = await testApp.module.get(IotCalibrationRunRepository).create({
      definitionId,
      definitionVersionId: null,
      deviceId: device.id,
      requestedBy: userId,
      inputSource: "bench_wizard",
      status: "computed",
    });
    assertSuccess(run);

    assertSuccess(await useCase.execute(definitionId, userId));

    const after = await testApp.module.get(IotCalibrationRunRepository).findById(run.value.id);
    assertSuccess(after);
    expect(after.value?.definitionVersionId).toBeNull();
  });

  it("releases a new version as the next number and keeps the earlier one as it was", async () => {
    assertSuccess(await useCase.execute(definitionId, userId));
    assertSuccess(await definitionRepository.openDraft(definitionId));
    assertSuccess(
      await definitionRepository.update(definitionId, {
        script: "submit({ v: 2 })",
        minFirmwareVersion: "1.06",
        maxFirmwareVersion: null,
      }),
    );

    const released = await useCase.execute(definitionId, userId);

    assertSuccess(released);
    expect(released.value).toMatchObject({
      version: 2,
      script: "submit({ v: 2 })",
      minFirmwareVersion: "1.06",
      maxFirmwareVersion: null,
    });
    const earlier = await definitionRepository.findRelease(definitionId, 1);
    assertSuccess(earlier);
    expect(earlier.value).toMatchObject({
      script: "submit({})",
      minFirmwareVersion: "1.03",
      maxFirmwareVersion: "1.05",
    });
  });

  it("refuses to release the same version twice", async () => {
    assertSuccess(await useCase.execute(definitionId, userId));

    const again = await useCase.execute(definitionId, userId);

    assertFailure(again);
    expect(again.error.statusCode).toBe(409);
    expect(again.error.message).toContain("already released");
  });

  it("reports a definition that is not there", async () => {
    const result = await useCase.execute(crypto.randomUUID(), userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});
