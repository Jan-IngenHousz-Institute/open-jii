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
  CalibrationDefinitionDetail,
  CalibrationDefinitionSummary,
  CalibrationDefinitionVersion,
  CalibrationDefinitionVersionSummary,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { and, calibrationDefinitions, eq, organizationMembers } from "@repo/database";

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
  isReference: false,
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
        const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

        const response = await testApp
          .patch(visibilityPath(created.body.id))
          .withAuth(userId)
          .send({ visibility: "public" })
          .expect(StatusCodes.OK);

        expect(response.body).toEqual({ id: created.body.id, visibility: "public" });
        await testApp
          .get(
            testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, {
              definitionId: created.body.id,
            }),
          )
          .withAuth(outsider)
          .expect(StatusCodes.OK);
      });

      // Publishing is one way: a method other labs may already have copied cannot be
      // taken back by making the row private again.
      it("refuses to take a public definition back to private (400)", async () => {
        const created = await createDefinition({ ...DEFINITION_BODY, visibility: "public" });

        await testApp
          .patch(visibilityPath(created.body.id))
          .withAuth(userId)
          .send({ visibility: "private" })
          .expect(StatusCodes.BAD_REQUEST);
      });

      it("returns 403 to someone who cannot manage it", async () => {
        const created = await createDefinition({ ...DEFINITION_BODY, visibility: "public" });
        const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

        await testApp
          .patch(visibilityPath(created.body.id))
          .withAuth(outsider)
          .send({ visibility: "public" })
          .expect(StatusCodes.FORBIDDEN);
      });
    });

    // Release is not Publish: it freezes the draft for runs and leaves visibility alone.
    describe("releasing", () => {
      const releasePath = (definitionId: string) =>
        testApp.resolveOrpcPath(contract.iot.releaseCalibrationDefinition, { definitionId });
      const detailPath = (definitionId: string) =>
        testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, { definitionId });

      it("releases a draft as version 1, and the detail says when and by whom (201)", async () => {
        const created = await createDefinition();

        const draft: SuperTestResponse<CalibrationDefinitionDetail> = await testApp
          .get(detailPath(created.body.id))
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(draft.body).toMatchObject({
          isDraft: true,
          releasedAt: null,
          releasedBy: null,
          latestReleasedVersion: null,
        });

        const released: SuperTestResponse<CalibrationDefinitionVersion> = await testApp
          .post(releasePath(created.body.id))
          .withAuth(userId)
          .send({})
          .expect(StatusCodes.CREATED);
        expect(released.body).toMatchObject({
          definitionId: created.body.id,
          version: 1,
          script: "submit({})",
          createdBy: userId,
        });

        const detail: SuperTestResponse<CalibrationDefinitionDetail> = await testApp
          .get(detailPath(created.body.id))
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(detail.body).toMatchObject({
          isDraft: false,
          releasedAt: released.body.createdAt,
          releasedBy: userId,
          releasedByName: "Bench Operator",
          latestReleasedVersion: 1,
          visibility: "private",
        });
      });

      it("lists only released definitions, or only drafts, when asked (200)", async () => {
        const released = await createDefinition({ ...DEFINITION_BODY, name: "Released one" });
        await createDefinition({ ...DEFINITION_BODY, name: "Draft one" });
        await testApp.post(releasePath(released.body.id)).withAuth(userId).send({});

        const listNames = async (query: object) => {
          const response: SuperTestResponse<CalibrationDefinitionSummary[]> = await testApp
            .get(testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitions))
            .query(query)
            .withAuth(userId)
            .expect(StatusCodes.OK);
          return response.body.map(({ name, isDraft, latestReleasedVersion }) => ({
            name,
            isDraft,
            latestReleasedVersion,
          }));
        };

        expect(await listNames({ released: "true" })).toEqual([
          { name: "Released one", isDraft: false, latestReleasedVersion: 1 },
        ]);
        expect(await listNames({ released: "false" })).toEqual([
          { name: "Draft one", isDraft: true, latestReleasedVersion: null },
        ]);
        expect(await listNames({})).toHaveLength(2);
      });

      it("keeps listing a calibration as released while its next version is a draft (200)", async () => {
        const created = await createDefinition({ ...DEFINITION_BODY, name: "Revised one" });
        await testApp.post(releasePath(created.body.id)).withAuth(userId).send({});
        await testApp
          .post(
            testApp.resolveOrpcPath(contract.iot.createCalibrationDraft, {
              definitionId: created.body.id,
            }),
          )
          .withAuth(userId)
          .send({});

        const list = async (query: object) => {
          const response: SuperTestResponse<CalibrationDefinitionSummary[]> = await testApp
            .get(testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitions))
            .query(query)
            .withAuth(userId)
            .expect(StatusCodes.OK);
          return response.body;
        };

        expect(await list({ released: "true" })).toMatchObject([
          { name: "Revised one", version: 2, isDraft: true, latestReleasedVersion: 1 },
        ]);
        expect(await list({ released: "false" })).toEqual([]);

        const detail: SuperTestResponse<CalibrationDefinitionDetail> = await testApp
          .get(detailPath(created.body.id))
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(detail.body).toMatchObject({ version: 2, isDraft: true, latestReleasedVersion: 1 });
      });

      it("closes the released version to edits (400)", async () => {
        const created = await createDefinition();
        await testApp.post(releasePath(created.body.id)).withAuth(userId).send({});

        await testApp
          .patch(
            testApp.resolveOrpcPath(contract.iot.updateCalibrationDefinition, {
              definitionId: created.body.id,
            }),
          )
          .withAuth(userId)
          .send({ script: "submit({'par': {}})" })
          .expect(StatusCodes.BAD_REQUEST);
      });

      it("refuses to release the same version twice (409)", async () => {
        const created = await createDefinition();
        await testApp.post(releasePath(created.body.id)).withAuth(userId).send({});

        await testApp
          .post(releasePath(created.body.id))
          .withAuth(userId)
          .send({})
          .expect(StatusCodes.CONFLICT);
      });

      it("returns 403 to someone who cannot edit it", async () => {
        const created = await createDefinition();
        const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

        await testApp
          .post(releasePath(created.body.id))
          .withAuth(outsider)
          .send({})
          .expect(StatusCodes.FORBIDDEN);
      });
    });

    describe("versions", () => {
      const releasePath = (definitionId: string) =>
        testApp.resolveOrpcPath(contract.iot.releaseCalibrationDefinition, { definitionId });
      const draftPath = (definitionId: string) =>
        testApp.resolveOrpcPath(contract.iot.createCalibrationDraft, { definitionId });
      const editPath = (definitionId: string) =>
        testApp.resolveOrpcPath(contract.iot.updateCalibrationDefinition, { definitionId });
      const fittingPath = (definitionId: string) =>
        testApp.resolveOrpcPath(contract.iot.getCalibrationVersionForFirmware, { definitionId });

      /** Version 1 applies up to 1.05, version 2 from 1.06 on. */
      async function createTwoVersions(): Promise<string> {
        const created = await createDefinition({
          ...DEFINITION_BODY,
          minFirmwareVersion: "1.03",
          maxFirmwareVersion: "1.05",
        });
        const definitionId = created.body.id;
        await testApp.post(releasePath(definitionId)).withAuth(userId).send({}).expect(201);
        await testApp.post(draftPath(definitionId)).withAuth(userId).send({}).expect(200);
        await testApp
          .patch(editPath(definitionId))
          .withAuth(userId)
          .send({
            minFirmwareVersion: "1.06",
            maxFirmwareVersion: null,
            script: "submit({ v: 2 })",
          })
          .expect(200);
        await testApp.post(releasePath(definitionId)).withAuth(userId).send({}).expect(201);
        return definitionId;
      }

      it("opens version 2 as a draft that can be edited again (200)", async () => {
        const created = await createDefinition();
        await testApp.post(releasePath(created.body.id)).withAuth(userId).send({});

        const draft: SuperTestResponse<CalibrationDefinition> = await testApp
          .post(draftPath(created.body.id))
          .withAuth(userId)
          .send({})
          .expect(StatusCodes.OK);
        expect(draft.body).toMatchObject({ id: created.body.id, version: 2 });

        const again: SuperTestResponse<CalibrationDefinition> = await testApp
          .post(draftPath(created.body.id))
          .withAuth(userId)
          .send({})
          .expect(StatusCodes.OK);
        expect(again.body.version).toBe(2);

        const edited: SuperTestResponse<CalibrationDefinition> = await testApp
          .patch(editPath(created.body.id))
          .withAuth(userId)
          .send({ maxFirmwareVersion: "1.05" })
          .expect(StatusCodes.OK);
        expect(edited.body.maxFirmwareVersion).toBe("1.05");
      });

      it("returns 403 on New version to someone who cannot edit it", async () => {
        const created = await createDefinition();
        await testApp.post(releasePath(created.body.id)).withAuth(userId).send({});
        const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

        await testApp
          .post(draftPath(created.body.id))
          .withAuth(outsider)
          .send({})
          .expect(StatusCodes.FORBIDDEN);
      });

      it("refuses a newest firmware below the oldest when created or edited (400)", async () => {
        await testApp
          .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDefinition))
          .withAuth(userId)
          .send({ ...DEFINITION_BODY, minFirmwareVersion: "1.06", maxFirmwareVersion: "1.05" })
          .expect(StatusCodes.BAD_REQUEST);

        const created = await createDefinition();
        await testApp
          .patch(editPath(created.body.id))
          .withAuth(userId)
          .send({ minFirmwareVersion: "1.06", maxFirmwareVersion: "1.05" })
          .expect(StatusCodes.BAD_REQUEST);
      });

      it("lists each released version with its range and who released it (200)", async () => {
        const definitionId = await createTwoVersions();

        const response: SuperTestResponse<CalibrationDefinitionVersionSummary[]> = await testApp
          .get(
            testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitionVersions, {
              definitionId,
            }),
          )
          .withAuth(userId)
          .expect(StatusCodes.OK);

        expect(response.body).toMatchObject([
          {
            version: 2,
            minFirmwareVersion: "1.06",
            maxFirmwareVersion: null,
            createdBy: userId,
            releasedByName: "Bench Operator",
          },
          {
            version: 1,
            minFirmwareVersion: "1.03",
            maxFirmwareVersion: "1.05",
            createdBy: userId,
            releasedByName: "Bench Operator",
          },
        ]);
        expect(response.body[0]).not.toHaveProperty("script");
        expect(typeof response.body[0].createdAt).toBe("string");
      });

      it("returns one earlier version read-only, and 404 for a number not released", async () => {
        const definitionId = await createTwoVersions();
        const versionPath = (version: string) =>
          testApp.resolveOrpcPath(contract.iot.getCalibrationDefinitionVersion, {
            definitionId,
            version,
          });

        const response: SuperTestResponse<CalibrationDefinitionVersion> = await testApp
          .get(versionPath("1"))
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(response.body).toMatchObject({
          version: 1,
          script: "submit({})",
          captureProcedure: PROCEDURE,
          maxFirmwareVersion: "1.05",
        });

        await testApp.get(versionPath("3")).withAuth(userId).expect(StatusCodes.NOT_FOUND);
      });

      it("answers the released version whose range holds the unit's firmware (200)", async () => {
        const definitionId = await createTwoVersions();

        const pick = async (query: object) => {
          const response: SuperTestResponse<CalibrationDefinitionVersion> = await testApp
            .get(fittingPath(definitionId))
            .query(query)
            .withAuth(userId)
            .expect(StatusCodes.OK);
          return response.body;
        };

        expect(await pick({})).toMatchObject({ version: 2, script: "submit({ v: 2 })" });
        expect(await pick({ firmware: "1.05" })).toMatchObject({
          version: 1,
          script: "submit({})",
          outputSchema: DEFINITION_BODY.outputSchema,
          captureProcedure: PROCEDURE,
          minFirmwareVersion: "1.03",
          maxFirmwareVersion: "1.05",
          createdBy: userId,
        });
        expect(await pick({ firmware: "1.06-rc1" })).toMatchObject({ version: 2 });
        expect(await pick({ firmwareUnreported: "false" })).toMatchObject({ version: 2 });
      });

      it("lists each calibration with the version the unit's firmware runs, and no script or procedure (200)", async () => {
        const definitionId = await createTwoVersions();

        const listFor = async (query: object) => {
          const response: SuperTestResponse<CalibrationDefinitionSummary[]> = await testApp
            .get(testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitions))
            .query({ family: "minipar", released: "true", ...query })
            .withAuth(userId)
            .expect(StatusCodes.OK);
          expect(response.body.map(({ id }) => id)).toEqual([definitionId]);
          return response.body[0];
        };

        const fitting = await listFor({ firmware: "1.05" });
        expect(fitting.fit).toEqual({
          fits: true,
          version: 1,
          instruments: PROCEDURE.instruments,
          writesDeviceName: false,
        });
        expect(fitting).not.toHaveProperty("script");
        expect(fitting).not.toHaveProperty("captureProcedure");

        const ranges = [
          { version: 2, minFirmwareVersion: "1.06", maxFirmwareVersion: null },
          { version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
        ];
        expect((await listFor({ firmware: "1.02" })).fit).toEqual({
          fits: false,
          reason: { code: "FIRMWARE_OUT_OF_RANGE", details: { firmwareVersion: "1.02", ranges } },
        });
        expect((await listFor({ firmwareUnreported: "true" })).fit).toEqual({
          fits: false,
          reason: { code: "FIRMWARE_NOT_REPORTED", details: { ranges } },
        });
        expect(await listFor({})).not.toHaveProperty("fit");
      });

      it("refuses a firmware a unit cannot have reported when listing (400)", async () => {
        await testApp
          .get(testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitions))
          .query({ firmware: "latest" })
          .withAuth(userId)
          .expect(StatusCodes.BAD_REQUEST);
      });

      describe("in production", () => {
        beforeEach(() => {
          vi.stubEnv("NODE_ENV", "production");
        });

        afterEach(() => {
          vi.unstubAllEnvs();
        });

        it("refuses firmware no released version holds with the code and every range (400)", async () => {
          const definitionId = await createTwoVersions();

          const response = await testApp
            .get(fittingPath(definitionId))
            .query({ firmware: "1.02" })
            .withAuth(userId)
            .expect(StatusCodes.BAD_REQUEST);

          expect(response.body).toMatchObject({
            data: {
              code: "FIRMWARE_OUT_OF_RANGE",
              details: {
                firmwareVersion: "1.02",
                ranges: [
                  { version: 2, minFirmwareVersion: "1.06", maxFirmwareVersion: null },
                  { version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
                ],
              },
            },
          });
        });

        it("refuses a unit that reported no firmware with the code and every range (400)", async () => {
          const definitionId = await createTwoVersions();

          const response = await testApp
            .get(fittingPath(definitionId))
            .query({ firmwareUnreported: "true" })
            .withAuth(userId)
            .expect(StatusCodes.BAD_REQUEST);

          expect(response.body).toMatchObject({
            data: {
              code: "FIRMWARE_NOT_REPORTED",
              details: {
                ranges: [
                  { version: 2, minFirmwareVersion: "1.06", maxFirmwareVersion: null },
                  { version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" },
                ],
              },
            },
          });
        });

        it("refuses a calibration with no released version with its own code (404)", async () => {
          const created = await createDefinition();

          const response = await testApp
            .get(fittingPath(created.body.id))
            .withAuth(userId)
            .expect(StatusCodes.NOT_FOUND);

          expect(response.body).toMatchObject({
            data: {
              code: "CALIBRATION_NOT_RELEASED",
              details: { definitionName: "PAR bench calibration" },
            },
          });
        });
      });
    });

    it("serves another user's definition while it is public, and 403 once private", async () => {
      const created = await createDefinition({ ...DEFINITION_BODY, visibility: "public" });
      const outsider = await testApp.createTestUser({ name: "Otto Outsider" });
      const path = testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, {
        definitionId: created.body.id,
      });

      expect(created.body.visibility).toBe("public");
      await testApp.get(path).withAuth(outsider).expect(StatusCodes.OK);

      await testApp.database
        .update(calibrationDefinitions)
        .set({ visibility: "private" })
        .where(eq(calibrationDefinitions.id, created.body.id));
      await testApp.get(path).withAuth(outsider).expect(StatusCodes.FORBIDDEN);
    });

    describe("a definition created without a visibility", () => {
      const definitionPath = (definitionId: string) =>
        testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, { definitionId });
      const listPath = () => testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitions);

      it("starts private, served to its author and 403 to another user", async () => {
        const created = await createDefinition();
        const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

        expect(created.body.visibility).toBe("private");
        await testApp.get(definitionPath(created.body.id)).withAuth(userId).expect(StatusCodes.OK);
        await testApp
          .get(definitionPath(created.body.id))
          .withAuth(outsider)
          .expect(StatusCodes.FORBIDDEN);
      });

      it("is listed, marked private, only to those who can open it", async () => {
        const created = await createDefinition();
        const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

        const own: SuperTestResponse<CalibrationDefinitionSummary[]> = await testApp
          .get(listPath())
          .withAuth(userId)
          .expect(StatusCodes.OK);
        const theirs: SuperTestResponse<CalibrationDefinitionSummary[]> = await testApp
          .get(listPath())
          .withAuth(outsider)
          .expect(StatusCodes.OK);

        expect(own.body).toEqual([
          expect.objectContaining({ id: created.body.id, visibility: "private" }),
        ]);
        expect(theirs.body.map((row) => row.id)).not.toContain(created.body.id);
      });

      it("opens to a person and to an organization member once the author shares it", async () => {
        const created = await createDefinition();
        const colleague = await testApp.createTestUser({ name: "Cora Colleague" });
        const organizationId = await testApp.createOrganization();
        const member = await testApp.createTestUser({ name: "Mia Member" });
        await testApp.addOrganizationMember(organizationId, userId, "member");
        await testApp.addOrganizationMember(organizationId, member, "member");
        const grantPath = testApp.resolveOrpcPath(contract.sharing.createGrant, {
          resourceType: "calibration_definition",
          id: created.body.id,
        });

        await testApp
          .post(grantPath)
          .withAuth(userId)
          .send({ granteeType: "user", granteeId: colleague, role: "viewer" })
          .expect(StatusCodes.CREATED);
        await testApp
          .post(grantPath)
          .withAuth(userId)
          .send({ granteeType: "organization", granteeId: organizationId, role: "viewer" })
          .expect(StatusCodes.CREATED);

        await testApp
          .get(definitionPath(created.body.id))
          .withAuth(colleague)
          .expect(StatusCodes.OK);
        await testApp.get(definitionPath(created.body.id)).withAuth(member).expect(StatusCodes.OK);
        const listed: SuperTestResponse<CalibrationDefinitionSummary[]> = await testApp
          .get(listPath())
          .withAuth(colleague)
          .expect(StatusCodes.OK);
        expect(listed.body.map((row) => row.id)).toContain(created.body.id);
      });

      // Authorship grants nothing on its own: an author who leaves the owning organization
      // cannot open it, so the list must not offer it either.
      it("leaves the list of an author who lost access to it", async () => {
        const owner = await testApp.createTestUser({ name: "Olga Owner" });
        const organizationId = await testApp.createOrganization();
        await testApp.addOrganizationMember(organizationId, owner, "owner");
        await testApp.addOrganizationMember(organizationId, userId, "admin");
        const created = await createDefinition({ ...DEFINITION_BODY, organizationId });

        await testApp.database
          .delete(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, organizationId),
              eq(organizationMembers.userId, userId),
            ),
          );

        await testApp
          .get(definitionPath(created.body.id))
          .withAuth(userId)
          .expect(StatusCodes.FORBIDDEN);
        const listed: SuperTestResponse<CalibrationDefinitionSummary[]> = await testApp
          .get(listPath())
          .withAuth(userId)
          .expect(StatusCodes.OK);
        expect(listed.body.map((row) => row.id)).not.toContain(created.body.id);
      });
    });

    // Rows stored with the column default stay public: nothing turns a public definition private.
    it("keeps a definition stored with the column default public to other users", async () => {
      const stored = await testApp.createCalibrationDefinition({
        name: "Older bench",
        createdBy: userId,
      });
      const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

      expect(stored.visibility).toBe("public");
      await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getCalibrationDefinition, {
            definitionId: stored.id,
          }),
        )
        .withAuth(outsider)
        .expect(StatusCodes.OK);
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
      const created = await createDefinition({ ...DEFINITION_BODY, visibility: "public" });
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
        visibility: "public",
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
        visibility: "public",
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

    describe("once a version is released with revision 1 and the draft names revision 2", () => {
      let declarationId: string;
      let definitionId: string;

      beforeEach(async () => {
        declarationId = await declare();
        const created = await createDefinition({
          ...DEFINITION_BODY,
          visibility: "public",
          organizationId,
          captureProcedure: naming({ id: declarationId, revision: 1 }),
        });
        definitionId = created.body.id;
        await testApp.releaseCalibrationDefinition(definitionId, userId);
        await reviseLampSupply(declarationId);
        await testApp
          .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDraft, { definitionId }))
          .withAuth(userId)
          .send({})
          .expect(StatusCodes.OK);
        await testApp
          .patch(
            testApp.resolveOrpcPath(contract.iot.updateCalibrationDefinition, { definitionId }),
          )
          .withAuth(userId)
          .send({ captureProcedure: naming({ id: declarationId, revision: 2 }) })
          .expect(StatusCodes.OK);
      });

      it("still reads the released revision to another organization's bench (200)", async () => {
        const response: SuperTestResponse<CalibrationRigDeclaration> = await testApp
          .get(rigDeclarationPath(definitionId, declarationId, 1))
          .withAuth(otherLabMember)
          .expect(StatusCodes.OK);

        expect(response.body).toMatchObject({ ...LAMP_SUPPLY, revision: 1 });
      });

      it("refuses the released revision to someone who may not read the calibration (403)", async () => {
        await testApp.database
          .update(calibrationDefinitions)
          .set({ visibility: "private" })
          .where(eq(calibrationDefinitions.id, definitionId));

        await testApp
          .get(rigDeclarationPath(definitionId, declarationId, 1))
          .withAuth(otherLabMember)
          .expect(StatusCodes.FORBIDDEN);
      });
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
          name: "releaseCalibrationDefinition",
          call: () =>
            testApp
              .post(
                testApp.resolveOrpcPath(contract.iot.releaseCalibrationDefinition, {
                  definitionId,
                }),
              )
              .withAuth(userId)
              .send({}),
        },
        {
          name: "createCalibrationDraft",
          call: () =>
            testApp
              .post(testApp.resolveOrpcPath(contract.iot.createCalibrationDraft, { definitionId }))
              .withAuth(userId)
              .send({}),
        },
        {
          name: "listCalibrationDefinitionVersions",
          call: () =>
            testApp
              .get(
                testApp.resolveOrpcPath(contract.iot.listCalibrationDefinitionVersions, {
                  definitionId,
                }),
              )
              .withAuth(userId),
        },
        {
          name: "getCalibrationDefinitionVersion",
          call: () =>
            testApp
              .get(
                testApp.resolveOrpcPath(contract.iot.getCalibrationDefinitionVersion, {
                  definitionId,
                  version: "1",
                }),
              )
              .withAuth(userId),
        },
        {
          name: "getCalibrationVersionForFirmware",
          call: () =>
            testApp
              .get(
                testApp.resolveOrpcPath(contract.iot.getCalibrationVersionForFirmware, {
                  definitionId,
                }),
              )
              .withAuth(userId),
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
