import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CalibrationOutputSchema } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { ReleaseCalibrationDefinitionUseCase } from "../release-calibration-definition/release-calibration-definition";
import { UpdateCalibrationDefinitionUseCase } from "../update-calibration-definition/update-calibration-definition";
import { CreateCalibrationDraftUseCase } from "./create-calibration-draft";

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

describe("CreateCalibrationDraftUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: CreateCalibrationDraftUseCase;
  let definitionRepository: IotCalibrationDefinitionRepository;
  let userId: string;
  let definitionId: string;

  const release = async () =>
    assertSuccess(
      await testApp.module.get(ReleaseCalibrationDefinitionUseCase).execute(definitionId, userId),
    );

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    useCase = testApp.module.get(CreateCalibrationDraftUseCase);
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

  it("opens the next version as a draft that starts from the latest release", async () => {
    await release();

    const draft = await useCase.execute(definitionId, userId);

    assertSuccess(draft);
    expect(draft.value).toMatchObject({
      id: definitionId,
      version: 2,
      captureProcedure: PROCEDURE,
      script: "submit({})",
      outputSchema: OUTPUT_SCHEMA,
      minFirmwareVersion: "1.03",
      maxFirmwareVersion: "1.05",
    });
    const current = await definitionRepository.findCurrentRelease(definitionId);
    assertSuccess(current);
    expect(current.value).toBeNull();
  });

  it("makes the calibration editable again while version 1 stays as it was", async () => {
    await release();
    assertSuccess(await useCase.execute(definitionId, userId));

    const edited = await testApp.module
      .get(UpdateCalibrationDefinitionUseCase)
      .execute(definitionId, { script: "submit({ v: 2 })", maxFirmwareVersion: null }, userId);

    assertSuccess(edited);
    expect(edited.value).toMatchObject({ script: "submit({ v: 2 })", maxFirmwareVersion: null });
    const versionOne = await definitionRepository.findRelease(definitionId, 1);
    assertSuccess(versionOne);
    expect(versionOne.value).toMatchObject({ script: "submit({})", maxFirmwareVersion: "1.05" });
  });

  // A calibration has at most one draft, so New version on a draft opens the one it has.
  it("changes nothing on a draft and answers with it", async () => {
    await release();
    assertSuccess(await useCase.execute(definitionId, userId));

    const again = await useCase.execute(definitionId, userId);

    assertSuccess(again);
    expect(again.value.version).toBe(2);
  });

  it("changes nothing on a calibration that was never released", async () => {
    const draft = await useCase.execute(definitionId, userId);

    assertSuccess(draft);
    expect(draft.value.version).toBe(1);
  });

  // The definition row is locked first, as a release and an edit lock it, so the three queue.
  it("opens one draft when two requests cross", async () => {
    await release();

    const [first, second] = await Promise.all([
      useCase.execute(definitionId, userId),
      useCase.execute(definitionId, userId),
    ]);

    assertSuccess(first);
    assertSuccess(second);
    expect([first.value.version, second.value.version]).toEqual([2, 2]);
  });

  it("reports a definition that is not there", async () => {
    const result = await useCase.execute(crypto.randomUUID(), userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});
