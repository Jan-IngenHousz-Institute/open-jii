import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type {
  CaptureProcedure,
  RigDeclarationRef,
} from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { CreateCalibrationDefinitionUseCase } from "./create-calibration-definition";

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

const OUTPUT_SCHEMA = { blocks: { par: { spec: { type: "number" as const } } } };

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

function rigNaming(declaration: RigDeclarationRef): CaptureProcedure {
  return {
    ...PROCEDURE,
    instruments: [{ role: "dut" }, { role: "lamp", handshake: "RIGOL", declaration }],
  };
}

describe("CreateCalibrationDefinitionUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: CreateCalibrationDefinitionUseCase;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Calibration Author" });
    useCase = testApp.module.get(CreateCalibrationDefinitionUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const body = (overrides: Record<string, unknown> = {}) => ({
    family: "minipar" as const,
    name: "PAR bench calibration",
    captureProcedure: PROCEDURE,
    script: "submit({})",
    outputSchema: OUTPUT_SCHEMA,
    ...overrides,
  });

  it("creates a definition in the author's personal organization", async () => {
    const created = await useCase.execute(body(), userId);
    assertSuccess(created);
    expect(created.value.organizationId).toBe(await testApp.personalOrganizationId(userId));
  });

  it("creates a private definition when the caller names no visibility", async () => {
    const created = await useCase.execute(body(), userId);
    assertSuccess(created);
    expect(created.value.visibility).toBe("private");
  });

  it("creates a public definition when the caller asks for one", async () => {
    const created = await useCase.execute(body({ visibility: "public" }), userId);
    assertSuccess(created);
    expect(created.value.visibility).toBe("public");
  });

  // Older firmware answers unknown commands with numbers that look like readings, so a
  // definition that names a floor must keep it: dropping it leaves the gate open forever.
  it("keeps the firmware floor the caller declared", async () => {
    const created = await useCase.execute(body({ minFirmwareVersion: "1.05" }), userId);
    assertSuccess(created);
    expect(created.value.minFirmwareVersion).toBe("1.05");
  });

  // A name is a label, not a key, exactly as it is for a protocol or a workbook.
  it("accepts a name that is already taken", async () => {
    const first = await useCase.execute(body(), userId);
    assertSuccess(first);

    const second = await useCase.execute(body(), userId);
    assertSuccess(second);
    expect(second.value.id).not.toBe(first.value.id);
  });

  it("accepts a name another author took, whatever the family", async () => {
    const first = await useCase.execute(body(), userId);
    assertSuccess(first);

    const outsider = await testApp.createTestUser({ name: "Otto Outsider" });
    const alongside = await useCase.execute(body({ family: "ambit" }), outsider);

    assertSuccess(alongside);
    expect(alongside.value.id).not.toBe(first.value.id);
  });

  describe("a rig role that names a declared instrument", () => {
    const declareIn = async (organizationId: string, declaredBy: string) => {
      const declared = await testApp.module
        .get(IotBenchInstrumentDeclarationRepository)
        .create(LAMP_SUPPLY, declaredBy, organizationId);
      assertSuccess(declared);
      return declared.value.id;
    };

    it("accepts a revision the calibration's own organization declared", async () => {
      const organizationId = await testApp.createOrganization("Photosynthesis Lab");
      await testApp.addOrganizationMember(organizationId, userId, "owner");
      const declarationId = await declareIn(organizationId, userId);

      const created = await useCase.execute(
        body({ organizationId, captureProcedure: rigNaming({ id: declarationId, revision: 1 }) }),
        userId,
      );

      assertSuccess(created);
      expect(created.value.captureProcedure.instruments[1]).toMatchObject({
        declaration: { id: declarationId, revision: 1 },
      });
    });

    it("accepts a revision declared in the personal workspace a calibration defaults to", async () => {
      const declarationId = await declareIn(await testApp.personalOrganizationId(userId), userId);

      const created = await useCase.execute(
        body({ captureProcedure: rigNaming({ id: declarationId, revision: 1 }) }),
        userId,
      );

      assertSuccess(created);
    });

    it("refuses a declaration of another organization, naming the role", async () => {
      const otherLab = await testApp.createOrganization("Other Lab");
      const otherMember = await testApp.createTestUser({ name: "Other Lab Member" });
      await testApp.addOrganizationMember(otherLab, otherMember, "owner");
      const declarationId = await declareIn(otherLab, otherMember);

      const created = await useCase.execute(
        body({ captureProcedure: rigNaming({ id: declarationId, revision: 1 }) }),
        userId,
      );

      assertFailure(created);
      expect(created.error.statusCode).toBe(400);
      expect(created.error.message).toBe(
        "A rig role names a declared instrument you cannot choose in this calibration's organization: lamp",
      );
    });

    it("refuses a revision of the calibration's organization to an author outside it", async () => {
      const organizationId = await testApp.createOrganization("Photosynthesis Lab");
      const member = await testApp.createTestUser({ name: "Lab Member" });
      await testApp.addOrganizationMember(organizationId, member, "owner");
      const declarationId = await declareIn(organizationId, member);

      const created = await useCase.execute(
        body({ organizationId, captureProcedure: rigNaming({ id: declarationId, revision: 1 }) }),
        userId,
      );

      assertFailure(created);
      expect(created.error.message).toBe(
        "A rig role names a declared instrument you cannot choose in this calibration's organization: lamp",
      );
    });

    it("refuses a revision its declaration does not have, as it refuses another organization's", async () => {
      const declarationId = await declareIn(await testApp.personalOrganizationId(userId), userId);

      const created = await useCase.execute(
        body({ captureProcedure: rigNaming({ id: declarationId, revision: 2 }) }),
        userId,
      );

      assertFailure(created);
      expect(created.error.message).toBe(
        "A rig role names a declared instrument you cannot choose in this calibration's organization: lamp",
      );
    });
  });

  it("creates in an organization the author belongs to", async () => {
    const organizationId = await testApp.createOrganization("Photosynthesis Lab");
    await testApp.addOrganizationMember(organizationId, userId, "owner");

    const created = await useCase.execute(body({ organizationId }), userId);

    assertSuccess(created);
    expect(created.value.organizationId).toBe(organizationId);
  });
});
