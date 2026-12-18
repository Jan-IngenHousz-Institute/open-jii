import { StatusCodes } from "http-status-codes";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type {
  CalibrationDefinition,
  CalibrationDefinitionSummary,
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
