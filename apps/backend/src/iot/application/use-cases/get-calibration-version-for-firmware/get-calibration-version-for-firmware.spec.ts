import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { GetCalibrationVersionForFirmwareUseCase } from "./get-calibration-version-for-firmware";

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

describe("GetCalibrationVersionForFirmwareUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetCalibrationVersionForFirmwareUseCase;
  let definitionRepository: IotCalibrationDefinitionRepository;
  let userId: string;
  let definitionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    useCase = testApp.module.get(GetCalibrationVersionForFirmwareUseCase);
    definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);

    const definition = await definitionRepository.create(
      {
        family: "minipar",
        name: "PAR bench calibration",
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: { blocks: { par: { spec: { type: "number" } } } },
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

  it("answers the released version that fits, with everything a run needs", async () => {
    assertSuccess(await definitionRepository.release(definitionId, userId));

    const version = await useCase.execute({ definitionId, firmware: "1.04" });

    assertSuccess(version);
    expect(version.value).toMatchObject({
      version: 1,
      captureProcedure: PROCEDURE,
      script: "submit({})",
      outputSchema: { blocks: { par: { spec: { type: "number" } } } },
      minFirmwareVersion: "1.03",
      maxFirmwareVersion: "1.05",
      createdBy: userId,
    });
  });

  it("tells a unit that reported no firmware from one that has not answered yet", async () => {
    assertSuccess(await definitionRepository.release(definitionId, userId));

    const unanswered = await useCase.execute({ definitionId });
    const unreported = await useCase.execute({ definitionId, firmwareUnreported: true });

    assertSuccess(unanswered);
    expect(unanswered.value.version).toBe(1);
    assertFailure(unreported);
    expect(unreported.error.code).toBe("FIRMWARE_NOT_REPORTED");
  });

  it("refuses a calibration that is still a first draft, naming it", async () => {
    const version = await useCase.execute({ definitionId });

    assertFailure(version);
    expect(version.error.code).toBe("CALIBRATION_NOT_RELEASED");
    expect(version.error.details).toEqual({ definitionName: "PAR bench calibration" });
  });

  it("reports a definition that is not there", async () => {
    const version = await useCase.execute({ definitionId: crypto.randomUUID() });

    assertFailure(version);
    expect(version.error.statusCode).toBe(404);
    expect(version.error.code).toBe("NOT_FOUND");
  });
});
