import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

import { assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { ListCalibrationDefinitionVersionsUseCase } from "./list-calibration-definition-versions";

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

describe("ListCalibrationDefinitionVersionsUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ListCalibrationDefinitionVersionsUseCase;
  let definitionRepository: IotCalibrationDefinitionRepository;
  let authorId: string;
  let reviserId: string;
  let definitionId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    authorId = await testApp.createTestUser({ name: "Calibration Author" });
    reviserId = await testApp.createTestUser({ name: "Calibration Reviser" });
    useCase = testApp.module.get(ListCalibrationDefinitionVersionsUseCase);
    definitionRepository = testApp.module.get(IotCalibrationDefinitionRepository);

    const definition = await definitionRepository.create(
      {
        family: "minipar",
        name: "PAR bench calibration",
        description: null,
        captureProcedure: PROCEDURE,
        script: "submit({})",
        outputSchema: { blocks: { par: { spec: { type: "number" } } } },
        maxFirmwareVersion: "1.05",
      },
      authorId,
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

  it("lists each released version, the highest first, with its range and who released it", async () => {
    assertSuccess(await definitionRepository.release(definitionId, authorId));
    assertSuccess(await definitionRepository.openDraft(definitionId));
    assertSuccess(
      await definitionRepository.update(definitionId, {
        minFirmwareVersion: "1.06",
        maxFirmwareVersion: null,
      }),
    );
    assertSuccess(await definitionRepository.release(definitionId, reviserId));

    const versions = await useCase.execute(definitionId);

    assertSuccess(versions);
    expect(versions.value).toMatchObject([
      { version: 2, minFirmwareVersion: "1.06", maxFirmwareVersion: null, createdBy: reviserId },
      { version: 1, minFirmwareVersion: null, maxFirmwareVersion: "1.05", createdBy: authorId },
    ]);
    expect(versions.value[0].createdAt).toBeInstanceOf(Date);
  });

  it("leaves out the open draft, which is the definition itself", async () => {
    assertSuccess(await definitionRepository.release(definitionId, authorId));
    assertSuccess(await definitionRepository.openDraft(definitionId));

    const versions = await useCase.execute(definitionId);

    assertSuccess(versions);
    expect(versions.value.map(({ version }) => version)).toEqual([1]);
  });

  it("lists nothing for a calibration never released", async () => {
    const versions = await useCase.execute(definitionId);

    assertSuccess(versions);
    expect(versions.value).toEqual([]);
  });
});
