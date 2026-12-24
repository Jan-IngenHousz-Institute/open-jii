import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import { calibrationDefinitions, eq, organizations } from "@repo/database";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { IotCalibrationDefinitionRepository } from "../../../core/repositories/iot-calibration-definition.repository";
import { CreateCalibrationDefinitionUseCase } from "../create-calibration-definition/create-calibration-definition";
import { GetCalibrationRigDeclarationUseCase } from "./get-calibration-rig-declaration";

const LAMP_SUPPLY: BenchInstrumentDeclarationContent = {
  name: "Rigol lamp supply",
  identityCommand: "*IDN?",
  identityText: "RIGOL",
  baudRate: 9600,
  lineEnding: "crlf",
  setpoints: [
    { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 6.6, decimals: 3 },
  ],
  readings: [],
  isReference: false,
  safeCommand: "OUTP OFF",
};

describe("GetCalibrationRigDeclarationUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetCalibrationRigDeclarationUseCase;
  let declarations: IotBenchInstrumentDeclarationRepository;
  let userId: string;
  let organizationId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    organizationId = await testApp.createOrganization("Photosynthesis Lab");
    await testApp.addOrganizationMember(organizationId, userId, "owner");
    useCase = testApp.module.get(GetCalibrationRigDeclarationUseCase);
    declarations = testApp.module.get(IotBenchInstrumentDeclarationRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const declare = async (content = LAMP_SUPPLY) => {
    const declared = await declarations.create(content, userId, organizationId);
    assertSuccess(declared);
    return declared.value.id;
  };

  const procedureNaming = (declarationId: string, revision: number): CaptureProcedure => ({
    instruments: [
      { role: "dut" },
      { role: "lamp", handshake: "RIGOL", declaration: { id: declarationId, revision } },
    ],
    steps: [
      {
        kind: "read",
        series: "par_sweep",
        read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
      },
    ],
  });

  const calibrationNaming = async (declarationId: string, revision: number) => {
    const created = await testApp.module.get(CreateCalibrationDefinitionUseCase).execute(
      {
        family: "minipar",
        name: "PAR bench calibration",
        organizationId,
        captureProcedure: procedureNaming(declarationId, revision),
        script: "submit({})",
        outputSchema: { blocks: { par: { spec: { type: "number" } } } },
      },
      userId,
    );
    assertSuccess(created);
    return created.value.id;
  };

  it("reads the revision the rig names, with the organization that declared it", async () => {
    const declarationId = await declare();
    const definitionId = await calibrationNaming(declarationId, 1);

    const result = await useCase.execute(definitionId, declarationId, 1);

    assertSuccess(result);
    expect(result.value).toMatchObject({
      ...LAMP_SUPPLY,
      declarationId,
      revision: 1,
      organizationId,
      organizationName: "Photosynthesis Lab",
    });
  });

  it("reads the named revision after the declaration has moved on, not the latest", async () => {
    const declarationId = await declare();
    const definitionId = await calibrationNaming(declarationId, 1);
    const revised = await declarations.addRevision(
      declarationId,
      { ...LAMP_SUPPLY, safeCommand: "CURR 0" },
      userId,
    );
    assertSuccess(revised);

    const result = await useCase.execute(definitionId, declarationId, 1);

    assertSuccess(result);
    expect(result.value.safeCommand).toBe("OUTP OFF");
  });

  // A calibration keeps its rig when it moves, and its new organization runs it at the bench.
  it("reads the named revision after the organization that declared it was deleted", async () => {
    const declarationId = await declare();
    const definitionId = await calibrationNaming(declarationId, 1);
    await testApp.database
      .update(calibrationDefinitions)
      .set({ organizationId: await testApp.createOrganization("Field Lab") })
      .where(eq(calibrationDefinitions.id, definitionId));
    await testApp.database.delete(organizations).where(eq(organizations.id, organizationId));

    const result = await useCase.execute(definitionId, declarationId, 1);

    assertSuccess(result);
    expect(result.value).toMatchObject({
      ...LAMP_SUPPLY,
      declarationId,
      revision: 1,
      organizationId: null,
      organizationName: null,
    });
  });

  it("refuses a revision of the named declaration the rig does not name", async () => {
    const declarationId = await declare();
    const definitionId = await calibrationNaming(declarationId, 1);
    const revised = await declarations.addRevision(
      declarationId,
      { ...LAMP_SUPPLY, safeCommand: "CURR 0" },
      userId,
    );
    assertSuccess(revised);

    const result = await useCase.execute(definitionId, declarationId, 2);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
    expect(result.error.message).toBe("Bench instrument declaration not found");
  });

  it("reads the revision a released version names once the next draft names another", async () => {
    const declarationId = await declare();
    const definitionId = await calibrationNaming(declarationId, 1);
    await testApp.releaseCalibrationDefinition(definitionId, userId);
    const revised = await declarations.addRevision(
      declarationId,
      { ...LAMP_SUPPLY, safeCommand: "CURR 0" },
      userId,
    );
    assertSuccess(revised);
    const definitions = testApp.module.get(IotCalibrationDefinitionRepository);
    assertSuccess(await definitions.openDraft(definitionId));
    assertSuccess(
      await definitions.update(definitionId, {
        captureProcedure: procedureNaming(declarationId, 2),
      }),
    );

    const released = await useCase.execute(definitionId, declarationId, 1);
    const drafted = await useCase.execute(definitionId, declarationId, 2);

    assertSuccess(released);
    expect(released.value.safeCommand).toBe("OUTP OFF");
    assertSuccess(drafted);
    expect(drafted.value.safeCommand).toBe("CURR 0");
  });

  it("refuses a revision no release and no draft names, once there are both", async () => {
    const declarationId = await declare();
    const definitionId = await calibrationNaming(declarationId, 1);
    await testApp.releaseCalibrationDefinition(definitionId, userId);
    for (const safeCommand of ["CURR 0", "CURR 0.0", "OUTP 0"]) {
      assertSuccess(
        await declarations.addRevision(declarationId, { ...LAMP_SUPPLY, safeCommand }, userId),
      );
    }
    const definitions = testApp.module.get(IotCalibrationDefinitionRepository);
    assertSuccess(await definitions.openDraft(definitionId));
    assertSuccess(
      await definitions.update(definitionId, {
        captureProcedure: procedureNaming(declarationId, 3),
      }),
    );

    for (const unnamed of [2, 4]) {
      const result = await useCase.execute(definitionId, declarationId, unnamed);

      assertFailure(result);
      expect(result.error.statusCode).toBe(404);
    }
  });

  it("refuses a declaration that only another calibration's release names", async () => {
    const definitionId = await calibrationNaming(await declare(), 1);
    await testApp.releaseCalibrationDefinition(definitionId, userId);
    const othersId = await declare({ ...LAMP_SUPPLY, name: "Keysight lamp supply" });
    const otherDefinitionId = await calibrationNaming(othersId, 1);
    await testApp.releaseCalibrationDefinition(otherDefinitionId, userId);

    const result = await useCase.execute(definitionId, othersId, 1);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
    assertSuccess(await useCase.execute(otherDefinitionId, othersId, 1));
  });

  it("refuses another declaration of the same organization", async () => {
    const definitionId = await calibrationNaming(await declare(), 1);
    const unnamedId = await declare({ ...LAMP_SUPPLY, name: "Keysight lamp supply" });

    const result = await useCase.execute(definitionId, unnamedId, 1);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });

  it("reports a calibration that is not there", async () => {
    const declarationId = await declare();

    const result = await useCase.execute("00000000-0000-4000-8000-000000000000", declarationId, 1);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});
