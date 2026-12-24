import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";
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

  it("changes the family of a calibration no version of which is released", async () => {
    const definitionId = await create();

    const updated = await useCase.execute(definitionId, { family: "ambit" }, userId);

    assertSuccess(updated);
    expect(updated.value.family).toBe("ambit");
  });

  // Version 1 and its runs name no family of their own; they read it from the calibration.
  it("refuses another family in the draft after a release", async () => {
    const definitionId = await create();
    assertSuccess(await definitionRepository.release(definitionId, userId));
    assertSuccess(await definitionRepository.openDraft(definitionId));

    const changed = await useCase.execute(definitionId, { family: "ambit" }, userId);
    const kept = await useCase.execute(
      definitionId,
      { family: "minipar", description: "Three light levels" },
      userId,
    );

    assertFailure(changed);
    expect(changed.error.statusCode).toBe(400);
    expect(changed.error.message).toBe(
      "The device family cannot change once a version is released; duplicate this calibration to make one for another family",
    );
    assertSuccess(kept);
    expect(kept.value).toMatchObject({ family: "minipar", description: "Three light levels" });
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

  describe("a rig role that names a declared instrument", () => {
    const LAMP_SUPPLY: BenchInstrumentDeclarationContent = {
      name: "Rigol lamp supply",
      identityCommand: "*IDN?",
      identityText: "RIGOL",
      baudRate: 9600,
      lineEnding: "crlf",
      setpoints: [
        {
          name: "current_a",
          unit: "A",
          command: "CURR {value}",
          min: 0,
          max: 6.6,
          decimals: 3,
        },
      ],
      readings: [],
      isReference: false,
      safeCommand: "OUTP OFF",
    };

    const declareIn = async (organizationId: string, declaredBy: string) => {
      const declared = await testApp.module
        .get(IotBenchInstrumentDeclarationRepository)
        .create(LAMP_SUPPLY, declaredBy, organizationId);
      assertSuccess(declared);
      return declared.value.id;
    };

    const naming = (id: string, revision = 1): CaptureProcedure => ({
      ...PROCEDURE,
      instruments: [
        { role: "dut" },
        { role: "lamp", handshake: "RIGOL", declaration: { id, revision } },
      ],
    });

    // An editor's grant on a calibration can go to someone outside its organization.
    const sharedWithOutsider = async () => {
      const lab = await testApp.createOrganization("Photosynthesis Lab");
      const owner = await testApp.createTestUser({ name: "Lab Owner" });
      await testApp.addOrganizationMember(lab, owner, "owner");
      const declarationId = await declareIn(lab, owner);
      const revised = await testApp.module
        .get(IotBenchInstrumentDeclarationRepository)
        .addRevision(declarationId, { ...LAMP_SUPPLY, safeCommand: "OUTP OFF;*RST" }, owner);
      assertSuccess(revised);

      const created = await createUseCase.execute(
        {
          family: "minipar",
          name: "Shared lamp bench",
          captureProcedure: naming(declarationId),
          script: "submit({})",
          outputSchema: { blocks: { par: { spec: { type: "number" } } } },
          organizationId: lab,
        },
        owner,
      );
      assertSuccess(created);

      return { definitionId: created.value.id, declarationId };
    };

    it("stores a role naming a revision of the calibration's organization", async () => {
      const definitionId = await create();
      const declarationId = await declareIn(await testApp.personalOrganizationId(userId), userId);

      const updated = await useCase.execute(
        definitionId,
        { captureProcedure: naming(declarationId) },
        userId,
      );

      assertSuccess(updated);
      expect(updated.value.captureProcedure.instruments[1]).toMatchObject({
        declaration: { id: declarationId, revision: 1 },
      });
    });

    it("refuses a declaration of another organization and keeps the stored rig", async () => {
      const definitionId = await create();
      const otherLab = await testApp.createOrganization("Other Lab");
      const otherMember = await testApp.createTestUser({ name: "Other Lab Member" });
      await testApp.addOrganizationMember(otherLab, otherMember, "owner");
      const declarationId = await declareIn(otherLab, otherMember);

      const updated = await useCase.execute(
        definitionId,
        { captureProcedure: naming(declarationId) },
        userId,
      );

      assertFailure(updated);
      expect(updated.error.statusCode).toBe(400);
      const reread = await definitionRepository.findById(definitionId);
      assertSuccess(reread);
      expect(reread.value?.captureProcedure.instruments).toEqual([{ role: "dut" }]);
    });

    it("refuses an editor outside the organization a revision the stored rig does not name", async () => {
      const { definitionId, declarationId } = await sharedWithOutsider();

      const updated = await useCase.execute(
        definitionId,
        { captureProcedure: naming(declarationId, 2) },
        userId,
      );

      assertFailure(updated);
      expect(updated.error.statusCode).toBe(400);
      expect(updated.error.message).toBe(
        "A rig role names a declared instrument you cannot choose in this calibration's organization: lamp",
      );
    });

    it("lets an editor outside the organization change the steps around the revision the rig names", async () => {
      const { definitionId, declarationId } = await sharedWithOutsider();
      const steps: CaptureProcedure["steps"] = [
        {
          kind: "read",
          series: "par_levels",
          read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
        },
      ];

      const updated = await useCase.execute(
        definitionId,
        { captureProcedure: { ...naming(declarationId), steps } },
        userId,
      );

      assertSuccess(updated);
      expect(updated.value.captureProcedure.steps).toEqual(steps);
    });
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
