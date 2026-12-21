import { StatusCodes } from "http-status-codes";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type {
  BenchInstrumentDeclaration,
  CalibrationRigDeclaration,
} from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type {
  CaptureProcedure,
  RigDeclarationRef,
} from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type {
  CalibrationDefinition,
  CalibrationDefinitionSummary,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { calibrationDefinitions, eq } from "@repo/database";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";

const PROCEDURE: CaptureProcedure = {
  instruments: [{ role: "dut" }],
  steps: [
    {
      kind: "read",
      series: "par_sweep",
      read: [{ instrument: "dut", command: "par_raw", as: "par_raw" }],
    },
  ],
  verify: [
    {
      kind: "read",
      series: "par_check",
      read: [{ instrument: "dut", command: "par", as: "par" }],
    },
  ],
};

const DEFINITION_BODY = {
  family: "minipar",
  name: "PAR bench calibration",
  captureProcedure: PROCEDURE,
  script: "submit({})",
  outputSchema: { blocks: { par: { spec: { type: "number" } } } },
};

const LAMP_SUPPLY = {
  name: "Rigol lamp supply",
  identityCommand: "*IDN?",
  identityText: "RIGOL",
  baudRate: 9600,
  lineEnding: "crlf",
  setpoints: [
    { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 6.6, decimals: 3 },
  ],
  readings: [],
  safeCommand: "OUTP OFF",
};

describe("IotCalibrationController", () => {
  const testApp = TestHarness.App;
  let userId: string;
  let analyticsAdapter: MockAnalyticsAdapter;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    analyticsAdapter = testApp.module.get(AnalyticsAdapter);
    analyticsAdapter.setFlag(FEATURE_FLAGS.CALIBRATION, true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function createDefinition(
    body: object = DEFINITION_BODY,
  ): Promise<SuperTestResponse<CalibrationDefinition>> {
    return testApp
      .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDefinition))
      .withAuth(userId)
      .send(body)
      .expect(StatusCodes.CREATED);
  }

  describe("calibration definitions", () => {
    it("creates a definition (201)", async () => {
      const response = await createDefinition();

      expect(response.body.version).toBe(1);
      expect(response.body.family).toBe("minipar");
      expect(response.body.script).toBe("submit({})");
    });

    it("returns 401 when unauthenticated", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDefinition))
        .withoutAuth()
        .send(DEFINITION_BODY)
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("returns 400 for a procedure the contract refuses", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDefinition))
        .withAuth(userId)
        .send({ ...DEFINITION_BODY, captureProcedure: { instruments: [], steps: [] } })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 403 when creating in an organization the caller is not a member of", async () => {
      const organizationId = await testApp.createOrganization();

      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDefinition))
        .withAuth(userId)
        .send({ ...DEFINITION_BODY, organizationId })
        .expect(StatusCodes.FORBIDDEN);
    });

    // A listing is browsed by family; the script and schema only matter once
    // a definition is chosen, so they stay off the summary rows.
    it("lists summaries without the script (200)", async () => {
      await createDefinition();

      const response: SuperTestResponse<CalibrationDefinitionSummary[]> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitions, { family: "minipar" }),
        )
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toHaveLength(1);
      expect(response.body[0].name).toBe("PAR bench calibration");
      expect(response.body[0]).not.toHaveProperty("script");
    });

    it("returns the full definition to its author (200)", async () => {
      const created = await createDefinition();

      const response: SuperTestResponse<CalibrationDefinition> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, {
            definitionId: created.body.id,
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.captureProcedure).toEqual(PROCEDURE);
    });

    // The response is what the author's page adopts, so a shape the contract refuses
    // reads to them as a save that failed, with the change already written.
    it("returns the edited definition in the shape the contract declares (200)", async () => {
      const created = await createDefinition();
      const rig: CaptureProcedure = {
        ...PROCEDURE,
        instruments: [{ role: "dut" }, { role: "lamp", handshake: "KIPRIM", model: "kiprim-dc" }],
        steps: [{ kind: "set", instrument: "lamp", set: "current_a", value: 0 }],
      };

      const response: SuperTestResponse<CalibrationDefinition> = await testApp
        .patch(
          testApp.resolveOrpcPath(contract.iot.updateCalibrationDefinition, {
            definitionId: created.body.id,
          }),
        )
        .withAuth(userId)
        .send({ captureProcedure: rig, family: "ambit" })
        .expect(StatusCodes.OK);

      expect(response.body.captureProcedure).toEqual(rig);
      expect(response.body.family).toBe("ambit");
      expect(typeof response.body.updatedAt).toBe("string");
    });

    describe("publishing", () => {
      const visibilityPath = (definitionId: string) =>
        testApp.resolveOrpcPath(contract.iot.setCalibrationDefinitionVisibility, { definitionId });

      it("publishes a private definition and returns its new visibility (200)", async () => {
        const created = await createDefinition();
        await testApp.database
          .update(calibrationDefinitions)
          .set({ visibility: "private" })
          .where(eq(calibrationDefinitions.id, created.body.id));

        const response = await testApp
          .patch(visibilityPath(created.body.id))
          .withAuth(userId)
          .send({ visibility: "public" })
          .expect(StatusCodes.OK);

        expect(response.body).toEqual({ id: created.body.id, visibility: "public" });
      });

      // Publishing is one way: a method other labs may already have copied cannot be
      // taken back by making the row private again.
      it("refuses to take a public definition back to private (400)", async () => {
        const created = await createDefinition();

        await testApp
          .patch(visibilityPath(created.body.id))
          .withAuth(userId)
          .send({ visibility: "private" })
          .expect(StatusCodes.BAD_REQUEST);
      });

      it("returns 403 to someone who cannot manage it", async () => {
        const created = await createDefinition();
        const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

        await testApp
          .patch(visibilityPath(created.body.id))
          .withAuth(outsider)
          .send({ visibility: "public" })
          .expect(StatusCodes.FORBIDDEN);
      });
    });

    // A definition is a shared recipe, public unless its owner withdraws it.
    it("serves another user's definition while it is public, and 403 once private", async () => {
      const created = await createDefinition();
      const outsider = await testApp.createTestUser({ name: "Otto Outsider" });
      const path = testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, {
        definitionId: created.body.id,
      });

      await testApp.get(path).withAuth(outsider).expect(StatusCodes.OK);

      await testApp.database
        .update(calibrationDefinitions)
        .set({ visibility: "private" })
        .where(eq(calibrationDefinitions.id, created.body.id));
      await testApp.get(path).withAuth(outsider).expect(StatusCodes.FORBIDDEN);
    });

    it("deletes the author's definition (204)", async () => {
      const created = await createDefinition();

      await testApp
        .delete(
          testApp.resolveOrpcPath(contract.iot.deleteCalibrationDefinition, {
            definitionId: created.body.id,
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.NO_CONTENT);

      const response: SuperTestResponse<CalibrationDefinitionSummary[]> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitions, { family: "minipar" }),
        )
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(response.body).toHaveLength(0);
    });

    it("returns 403 when deleting another user's definition", async () => {
      const created = await createDefinition();
      const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

      await testApp
        .delete(
          testApp.resolveOrpcPath(contract.iot.deleteCalibrationDefinition, {
            definitionId: created.body.id,
          }),
        )
        .withAuth(outsider)
        .expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("a rig role that names a declared instrument", () => {
    let organizationId: string;
    let otherLabMember: string;

    beforeEach(async () => {
      organizationId = await testApp.createOrganization("Photosynthesis Lab");
      await testApp.addOrganizationMember(organizationId, userId, "owner");
      otherLabMember = await testApp.createTestUser({ name: "Other Lab Operator" });
      await testApp.addOrganizationMember(await testApp.createOrganization(), otherLabMember);
    });

    async function declare(name = LAMP_SUPPLY.name): Promise<string> {
      const response: SuperTestResponse<BenchInstrumentDeclaration> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createBenchInstrumentDeclaration))
        .withAuth(userId)
        .send({ ...LAMP_SUPPLY, name, organizationId })
        .expect(StatusCodes.CREATED);
      return response.body.id;
    }

    function naming(declaration: RigDeclarationRef): CaptureProcedure {
      return {
        ...PROCEDURE,
        instruments: [{ role: "dut" }, { role: "lamp", handshake: "RIGOL", declaration }],
      };
    }

    const rigDeclarationPath = (definitionId: string, declarationId: string, revision: number) =>
      testApp.resolveOrpcPath(contract.iot.getCalibrationRigDeclaration, {
        definitionId,
        declarationId,
        revision: String(revision),
      });

    async function reviseLampSupply(declarationId: string) {
      await testApp
        .put(
          testApp.resolveOrpcPath(contract.iot.updateBenchInstrumentDeclaration, { declarationId }),
        )
        .withAuth(userId)
        .send({ ...LAMP_SUPPLY, safeCommand: "CURR 0" })
        .expect(StatusCodes.OK);
    }

    it("reads the revision the rig names to another organization's bench that may read the calibration (200)", async () => {
      const declarationId = await declare();
      const created = await createDefinition({
        ...DEFINITION_BODY,
        organizationId,
        captureProcedure: naming({ id: declarationId, revision: 1 }),
      });

      const response: SuperTestResponse<CalibrationRigDeclaration> = await testApp
        .get(rigDeclarationPath(created.body.id, declarationId, 1))
        .withAuth(otherLabMember)
        .expect(StatusCodes.OK);

      expect(response.body).toMatchObject({
        ...LAMP_SUPPLY,
        declarationId,
        revision: 1,
        organizationId,
        organizationName: "Photosynthesis Lab",
      });
    });

    it("refuses that bench a revision the rig does not name, and every other declaration of the organization (404)", async () => {
      const declarationId = await declare();
      const unnamedId = await declare("Keysight lamp supply");
      await reviseLampSupply(declarationId);
      const created = await createDefinition({
        ...DEFINITION_BODY,
        organizationId,
        captureProcedure: naming({ id: declarationId, revision: 1 }),
      });

      await testApp
        .get(rigDeclarationPath(created.body.id, declarationId, 2))
        .withAuth(otherLabMember)
        .expect(StatusCodes.NOT_FOUND);
      await testApp
        .get(rigDeclarationPath(created.body.id, unnamedId, 1))
        .withAuth(otherLabMember)
        .expect(StatusCodes.NOT_FOUND);
      await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getBenchInstrumentDeclarationRevision, {
            declarationId,
            revision: "1",
          }),
        )
        .withAuth(otherLabMember)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("refuses the revision to someone who may not read the calibration (403)", async () => {
      const declarationId = await declare();
      const created = await createDefinition({
        ...DEFINITION_BODY,
        organizationId,
        captureProcedure: naming({ id: declarationId, revision: 1 }),
      });
      await testApp.database
        .update(calibrationDefinitions)
        .set({ visibility: "private" })
        .where(eq(calibrationDefinitions.id, created.body.id));

      await testApp
        .get(rigDeclarationPath(created.body.id, declarationId, 1))
        .withAuth(otherLabMember)
        .expect(StatusCodes.FORBIDDEN);
    });

    it("keeps the role on the revision it named when the declaration changes (200)", async () => {
      const declarationId = await declare();
      const created = await createDefinition({
        ...DEFINITION_BODY,
        organizationId,
        captureProcedure: naming({ id: declarationId, revision: 1 }),
      });

      await reviseLampSupply(declarationId);

      const definition: SuperTestResponse<CalibrationDefinition> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, {
            definitionId: created.body.id,
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(definition.body.captureProcedure.instruments[1]).toMatchObject({
        declaration: { id: declarationId, revision: 1 },
      });

      const revision: SuperTestResponse<CalibrationRigDeclaration> = await testApp
        .get(rigDeclarationPath(created.body.id, declarationId, 1))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(revision.body.safeCommand).toBe(LAMP_SUPPLY.safeCommand);
    });

    it("refuses to store a rig naming another organization's declaration (400)", async () => {
      const declarationId = await declare();

      const refused = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDefinition))
        .withAuth(otherLabMember)
        .send({ ...DEFINITION_BODY, captureProcedure: naming({ id: declarationId, revision: 1 }) })
        .expect(StatusCodes.BAD_REQUEST);
      expect(refused.text).toContain(
        "A rig role names a declared instrument you cannot choose in this calibration's organization: lamp",
      );

      const own = await createDefinition({ ...DEFINITION_BODY, organizationId });
      const outsideDeclaration: SuperTestResponse<BenchInstrumentDeclaration> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createBenchInstrumentDeclaration))
        .withAuth(userId)
        .send(LAMP_SUPPLY)
        .expect(StatusCodes.CREATED);

      await testApp
        .patch(
          testApp.resolveOrpcPath(contract.iot.updateCalibrationDefinition, {
            definitionId: own.body.id,
          }),
        )
        .withAuth(userId)
        .send({ captureProcedure: naming({ id: outsideDeclaration.body.id, revision: 1 }) })
        .expect(StatusCodes.BAD_REQUEST);
    });
  });

  // Hidden until PostHog targets someone: the gate sits in front of every handler, so even
  // the owner of a definition gets nothing from it.
  describe("while calibration is flagged off", () => {
    it("refuses every definition endpoint (403)", async () => {
      const created: SuperTestResponse<CalibrationDefinition> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDefinition))
        .withAuth(userId)
        .send(DEFINITION_BODY)
        .expect(StatusCodes.CREATED);
      const definitionId = created.body.id;
      analyticsAdapter.setFlag(FEATURE_FLAGS.CALIBRATION, false);

      const endpoints = [
        {
          name: "listCalibrationDefinitions",
          call: () =>
            testApp
              .get(testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitions))
              .withAuth(userId),
        },
        {
          name: "getCalibrationDefinition",
          call: () =>
            testApp
              .get(testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, { definitionId }))
              .withAuth(userId),
        },
        {
          name: "createCalibrationDefinition",
          call: () =>
            testApp
              .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDefinition))
              .withAuth(userId)
              .send(DEFINITION_BODY),
        },
        {
          name: "updateCalibrationDefinition",
          call: () =>
            testApp
              .patch(
                testApp.resolveOrpcPath(contract.iot.updateCalibrationDefinition, { definitionId }),
              )
              .withAuth(userId)
              .send({ name: "Renamed" }),
        },
        {
          name: "setCalibrationDefinitionVisibility",
          call: () =>
            testApp
              .patch(
                testApp.resolveOrpcPath(contract.iot.setCalibrationDefinitionVisibility, {
                  definitionId,
                }),
              )
              .withAuth(userId)
              .send({ visibility: "public" }),
        },
        {
          name: "deleteCalibrationDefinition",
          call: () =>
            testApp
              .delete(
                testApp.resolveOrpcPath(contract.iot.deleteCalibrationDefinition, { definitionId }),
              )
              .withAuth(userId),
        },
        {
          name: "getCalibrationRigDeclaration",
          call: () =>
            testApp
              .get(
                testApp.resolveOrpcPath(contract.iot.getCalibrationRigDeclaration, {
                  definitionId,
                  declarationId: "6f1f6c2e-0d5c-4f3e-9a51-3f3a2b1c0d9e",
                  revision: "1",
                }),
              )
              .withAuth(userId),
        },
      ];

      for (const endpoint of endpoints) {
        const response = await endpoint.call();
        expect({ endpoint: endpoint.name, status: response.status }).toEqual({
          endpoint: endpoint.name,
          status: StatusCodes.FORBIDDEN,
        });
      }
    });
  });
});
