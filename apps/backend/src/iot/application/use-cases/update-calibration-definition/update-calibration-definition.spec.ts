import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../../core/repositories/iot-calibration-run.repository";
import { CreateCalibrationDefinitionUseCase } from "../create-calibration-definition/create-calibration-definition";
import { UpdateCalibrationDefinitionUseCase } from "./update-calibration-definition";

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

describe("UpdateCalibrationDefinitionUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: UpdateCalibrationDefinitionUseCase;
  let createUseCase: CreateCalibrationDefinitionUseCase;
  let runRepository: IotCalibrationRunRepository;
  let definitionRepository: IotCalibrationDefinitionRepository;
  let userId: string;
  let deviceId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    useCase = testApp.module.get(UpdateCalibrationDefinitionUseCase);
    createUseCase = testApp.module.get(CreateCalibrationDefinitionUseCase);
    runRepository = testApp.module.get(IotCalibrationRunRepository);
    definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" });
    deviceId = device.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const create = async (name = "PAR bench calibration") => {
    const created = await createUseCase.execute(
      {
        family: "minipar",
        name,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: { blocks: { par: { spec: { type: "number" } } } },
      },
      userId,
    );
    assertSuccess(created);
    return created.value.id;
  };

  it("edits the artefacts the author changed and leaves the rest", async () => {
    const definitionId = await create();

    const updated = await useCase.execute(
      definitionId,
      { description: "Three light levels and darkness", script: "submit({'par': {}})" },
      userId,
    );

    assertSuccess(updated);
    expect(updated.value.description).toBe("Three light levels and darkness");
    expect(updated.value.script).toBe("submit({'par': {}})");
    expect(updated.value.name).toBe("PAR bench calibration");
  });

  // Test runs rely on nothing, so a draft stays open to edits however often it has run.
  it("edits a draft after any number of test runs", async () => {
    const definitionId = await create();
    for (let attempt = 0; attempt < 2; attempt++) {
      const run = await runRepository.create({
        definitionId,
        definitionVersionId: null,
        deviceId,
        requestedBy: userId,
        inputSource: "bench_wizard",
        status: "computed",
      });
      assertSuccess(run);
    }

    const updated = await useCase.execute(definitionId, { script: "submit({'par': {}})" }, userId);

    assertSuccess(updated);
    expect(updated.value.script).toBe("submit({'par': {}})");
  });

  // Runs from the release on rely on the version, so it never changes under them.
  it("refuses to edit a released definition and keeps its release copy", async () => {
    const definitionId = await create();
    const released = await definitionRepository.release(definitionId, userId);
    assertSuccess(released);

    const updated = await useCase.execute(definitionId, { script: "submit({'par': {}})" }, userId);

    assertFailure(updated);
    expect(updated.error.message).toBe(
      "This calibration is released and cannot be edited; open a new version to change it",
    );
    const current = await definitionRepository.findById(definitionId);
    assertSuccess(current);
    expect(current.value?.script).toBe("submit({})");
    expect(released.value?.script).toBe("submit({})");
  });

  // The contract sees one end of the range in the body; the other is stored.
  it("refuses an edit that leaves the newest firmware below the stored oldest", async () => {
    const definitionId = await create();
    assertSuccess(await useCase.execute(definitionId, { minFirmwareVersion: "1.06" }, userId));

    const lowered = await useCase.execute(definitionId, { maxFirmwareVersion: "1.05" }, userId);
    const raised = await useCase.execute(definitionId, { maxFirmwareVersion: "1.06" }, userId);

    assertFailure(lowered);
    expect(lowered.error.statusCode).toBe(400);
    expect(lowered.error.message).toBe(
      "The newest firmware 1.05 must not be below the oldest 1.06",
    );
    assertSuccess(raised);
    expect(raised.value).toMatchObject({ minFirmwareVersion: "1.06", maxFirmwareVersion: "1.06" });
  });

  it("refuses an edit that raises the oldest firmware above the stored newest", async () => {
    const definitionId = await create();
    assertSuccess(await useCase.execute(definitionId, { maxFirmwareVersion: "1.05" }, userId));

    const result = await useCase.execute(definitionId, { minFirmwareVersion: "1.06" }, userId);

    assertFailure(result);
    expect(result.error.message).toBe("The newest firmware 1.05 must not be below the oldest 1.06");
  });

  it("allows a rename onto a name another definition holds", async () => {
    const definitionId = await create();
    await create("Spectral bench calibration");

    const updated = await useCase.execute(
      definitionId,
      { name: "Spectral bench calibration" },
      userId,
    );

    assertSuccess(updated);
    expect(updated.value.name).toBe("Spectral bench calibration");
  });

  it("lets a definition keep its own name", async () => {
    const definitionId = await create();

    const updated = await useCase.execute(
      definitionId,
      { name: "PAR bench calibration", description: "unchanged name" },
      userId,
    );

    assertSuccess(updated);
  });

  it("reports a definition that is not there", async () => {
    const updated = await useCase.execute(crypto.randomUUID(), { script: "submit({})" }, userId);

    assertFailure(updated);
    expect(updated.error.statusCode).toBe(404);
  });

  it("leaves the stored procedure parseable after an edit", async () => {
    const definitionId = await create();

    const updated = await useCase.execute(
      definitionId,
      {
        captureProcedure: {
          ...PROCEDURE,
          steps: [{ kind: "settle", ms: 500 }, ...PROCEDURE.steps],
        },
      },
      userId,
    );
    assertSuccess(updated);

    const reread = await definitionRepository.findById(definitionId);
    assertSuccess(reread);
    expect(reread.value?.captureProcedure.steps).toHaveLength(2);
  });
});
