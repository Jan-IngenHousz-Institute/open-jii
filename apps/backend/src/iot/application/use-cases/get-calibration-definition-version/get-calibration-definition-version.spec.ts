import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { GetCalibrationDefinitionVersionUseCase } from "./get-calibration-definition-version";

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

describe("GetCalibrationDefinitionVersionUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetCalibrationDefinitionVersionUseCase;
  let definitionRepository: IotCalibrationDefinitionRepository;
  let userId: string;
  let definitionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    useCase = testApp.module.get(GetCalibrationDefinitionVersionUseCase);
    definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);

    const definition = await definitionRepository.create(
      {
        family: "minipar",
        name: "PAR bench calibration",
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: { blocks: { par: { spec: { type: "number" } } } },
      },
      userId,
    );
    assertSuccess(definition);
    definitionId = definition.value[0].id;
    assertSuccess(await definitionRepository.release(definitionId, userId));
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("returns an earlier version as it was released, after the draft moved on", async () => {
    assertSuccess(await definitionRepository.openDraft(definitionId));
    assertSuccess(await definitionRepository.update(definitionId, { script: "submit({ v: 2 })" }));

    const version = await useCase.execute(definitionId, 1);

    assertSuccess(version);
    expect(version.value).toMatchObject({
      definitionId,
      version: 1,
      captureProcedure: PROCEDURE,
      script: "submit({})",
      createdBy: userId,
    });
  });

  it("reports a number that is not released, the open draft's included", async () => {
    assertSuccess(await definitionRepository.openDraft(definitionId));

    const draft = await useCase.execute(definitionId, 2);

    assertFailure(draft);
    expect(draft.error.statusCode).toBe(404);
    expect(draft.error.message).toBe("Version 2 of this calibration is not released");
  });
});
