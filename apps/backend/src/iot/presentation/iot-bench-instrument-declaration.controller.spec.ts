import { faker } from "@faker-js/faker";
import { StatusCodes } from "http-status-codes";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type {
  BenchInstrumentDeclaration,
  BenchInstrumentDeclarationDetail,
  BenchInstrumentDeclarationRevision,
} from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";

const LAMP_SUPPLY = {
  name: "Rigol lamp supply",
  identityCommand: "*IDN?",
  identityText: "RIGOL",
  baudRate: 9600,
  lineEnding: "crlf",
  setpoints: [
    { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 6.6, decimals: 3 },
  ],
  readings: [{ name: "current_out", unit: "A", command: "MEAS:CURR?", pattern: "^([-+0-9.eE]+)$" }],
  isReference: false,
  safeCommand: "OUTP OFF",
};

describe("IotBenchInstrumentDeclarationController", () => {
  const testApp = TestHarness.App;
  let analyticsAdapter: MockAnalyticsAdapter;
  let operator: string;
  let organizationId: string;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    analyticsAdapter = testApp.module.get(AnalyticsAdapter);
    analyticsAdapter.setFlag(FEATURE_FLAGS.CALIBRATION, true);

    operator = await testApp.createTestUser({ name: "Bench Operator" });
    organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, operator);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const createPath = () => testApp.resolveOrpcPath(contract.iot.createBenchInstrumentDeclaration);
  const declarationPath = (declarationId: string) =>
    testApp.resolveOrpcPath(contract.iot.getBenchInstrumentDeclaration, { declarationId });
  const updatePath = (declarationId: string) =>
    testApp.resolveOrpcPath(contract.iot.updateBenchInstrumentDeclaration, { declarationId });
  const revisionPath = (declarationId: string, revision: number) =>
    testApp.resolveOrpcPath(contract.iot.getBenchInstrumentDeclarationRevision, {
      declarationId,
      revision: String(revision),
    });
  const listPath = () =>
    `${testApp.resolveOrpcPath(contract.iot.listBenchInstrumentDeclarations)}?organizationId=${organizationId}`;
  const myListPath = () => testApp.resolveOrpcPath(contract.iot.listMyBenchInstrumentDeclarations);

  async function declare(): Promise<SuperTestResponse<BenchInstrumentDeclaration>> {
    return testApp
      .post(createPath())
      .withAuth(operator)
      .send({ ...LAMP_SUPPLY, organizationId })
      .expect(StatusCodes.CREATED);
  }

  async function outsiders() {
    const stranger = await testApp.createTestUser({ name: "Otto Outsider" });
    const otherMember = await testApp.createTestUser({ name: "Other Lab" });
    await testApp.addOrganizationMember(await testApp.createOrganization(), otherMember);
    return { stranger, otherMember };
  }

  describe("declaring", () => {
    it("stores revision 1 in the operator's organization (201)", async () => {
      const response = await declare();

      expect(response.body.organizationId).toBe(organizationId);
      expect(response.body.latestRevision).toMatchObject({ ...LAMP_SUPPLY, revision: 1 });
    });

    it("returns 400 for a setpoint command without its value", async () => {
      await testApp
        .post(createPath())
        .withAuth(operator)
        .send({
          ...LAMP_SUPPLY,
          organizationId,
          setpoints: [{ ...LAMP_SUPPLY.setpoints[0], command: "CURR 1" }],
        })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 403 when declaring in an organization the caller is not a member of", async () => {
      const { stranger, otherMember } = await outsiders();

      for (const userId of [stranger, otherMember]) {
        await testApp
          .post(createPath())
          .withAuth(userId)
          .send({ ...LAMP_SUPPLY, organizationId })
          .expect(StatusCodes.FORBIDDEN);
      }
    });

    it.each([
      ["an instrument that does not say whether it is a reference", { isReference: undefined }],
      ["a reference without a reading", { isReference: true, readings: [] }],
    ])("returns 400 for %s", async (_label, change) => {
      await testApp
        .post(createPath())
        .withAuth(operator)
        .send({ ...LAMP_SUPPLY, ...change, organizationId })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 401 when unauthenticated", async () => {
      await testApp
        .post(createPath())
        .withoutAuth()
        .send({ ...LAMP_SUPPLY, organizationId })
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("inside the owning organization", () => {
    let member: string;
    let admin: string;
    let declarationId: string;

    beforeEach(async () => {
      member = await testApp.createTestUser({ name: "Lab Member" });
      await testApp.addOrganizationMember(organizationId, member);
      admin = await testApp.createTestUser({ name: "Lab Admin" });
      await testApp.addOrganizationMember(organizationId, admin, "admin");
      declarationId = (await declare()).body.id;
    });

    it("stores an admin's change as the next revision (200)", async () => {
      const response: SuperTestResponse<BenchInstrumentDeclaration> = await testApp
        .put(updatePath(declarationId))
        .withAuth(admin)
        .send({ ...LAMP_SUPPLY, lineEnding: "lf" })
        .expect(StatusCodes.OK);

      expect(response.body.latestRevision).toMatchObject({ revision: 2, lineEnding: "lf" });
    });

    it("stores nothing for an update equal to the latest revision (200)", async () => {
      const response: SuperTestResponse<BenchInstrumentDeclaration> = await testApp
        .put(updatePath(declarationId))
        .withAuth(admin)
        .send(LAMP_SUPPLY)
        .expect(StatusCodes.OK);

      expect(response.body.latestRevision.revision).toBe(1);
    });

    // A plain member reads the declaration but cannot change it, as with a calibration.
    it("refuses a plain member's change (403)", async () => {
      await testApp
        .put(updatePath(declarationId))
        .withAuth(member)
        .send({ ...LAMP_SUPPLY, setpoints: [{ ...LAMP_SUPPLY.setpoints[0], max: 30 }] })
        .expect(StatusCodes.FORBIDDEN);
    });

    it("reads the declaration with its revisions, and one revision by number (200)", async () => {
      await testApp
        .put(updatePath(declarationId))
        .withAuth(admin)
        .send({ ...LAMP_SUPPLY, safeCommand: "CURR 0" })
        .expect(StatusCodes.OK);

      const detail: SuperTestResponse<BenchInstrumentDeclarationDetail> = await testApp
        .get(declarationPath(declarationId))
        .withAuth(member)
        .expect(StatusCodes.OK);
      const first: SuperTestResponse<BenchInstrumentDeclarationRevision> = await testApp
        .get(revisionPath(declarationId, 1))
        .withAuth(member)
        .expect(StatusCodes.OK);

      expect(detail.body.latestRevision.safeCommand).toBe("CURR 0");
      expect(detail.body.revisions.map(({ revision }) => revision)).toEqual([2, 1]);
      expect(first.body.safeCommand).toBe("OUTP OFF");
    });

    it("lists the organization's declarations (200)", async () => {
      const response: SuperTestResponse<BenchInstrumentDeclaration[]> = await testApp
        .get(listPath())
        .withAuth(member)
        .expect(StatusCodes.OK);

      expect(response.body.map(({ id }) => id)).toEqual([declarationId]);
    });

    it("lists a member the declarations of all their organizations in one read (200)", async () => {
      const response: SuperTestResponse<BenchInstrumentDeclaration[]> = await testApp
        .get(myListPath())
        .withAuth(member)
        .expect(StatusCodes.OK);

      expect(response.body.map(({ id }) => id)).toEqual([declarationId]);
      expect(response.body[0].organizationId).toBe(organizationId);
    });
  });

  // The refusal for a declaration that exists is the refusal for one that does not, so a
  // stranger cannot probe for another lab's instruments.
  describe("outside the owning organization", () => {
    let declarationId: string;
    let stranger: string;
    let otherMember: string;

    beforeEach(async () => {
      declarationId = (await declare()).body.id;
      ({ stranger, otherMember } = await outsiders());
    });

    it.each([
      ["stranger", () => stranger],
      ["member of another organization", () => otherMember],
    ])("answers a %s 404 on every declaration route", async (_label, caller) => {
      const unknownId = faker.string.uuid();

      for (const id of [declarationId, unknownId]) {
        await testApp.get(declarationPath(id)).withAuth(caller()).expect(StatusCodes.NOT_FOUND);
        await testApp.get(revisionPath(id, 1)).withAuth(caller()).expect(StatusCodes.NOT_FOUND);
        await testApp
          .put(updatePath(id))
          .withAuth(caller())
          .send(LAMP_SUPPLY)
          .expect(StatusCodes.NOT_FOUND);
      }
    });

    it.each([
      ["stranger", () => stranger],
      ["member of another organization", () => otherMember],
    ])("refuses a %s the organization's list (403)", async (_label, caller) => {
      await testApp.get(listPath()).withAuth(caller()).expect(StatusCodes.FORBIDDEN);
    });

    it.each([
      ["stranger", () => stranger],
      ["member of another organization", () => otherMember],
    ])("lists a %s none of the organization's declarations (200)", async (_label, caller) => {
      const response: SuperTestResponse<BenchInstrumentDeclaration[]> = await testApp
        .get(myListPath())
        .withAuth(caller())
        .expect(StatusCodes.OK);

      expect(response.body).toEqual([]);
    });
  });

  // The gate sits in front of every handler, so even an admin gets nothing from it.
  describe("while calibration is flagged off", () => {
    it("refuses every declaration endpoint (403)", async () => {
      const declarationId = (await declare()).body.id;
      const admin = await testApp.createTestUser({ name: "Lab Admin" });
      await testApp.addOrganizationMember(organizationId, admin, "admin");
      analyticsAdapter.setFlag(FEATURE_FLAGS.CALIBRATION, false);

      const endpoints = [
        {
          name: "listBenchInstrumentDeclarations",
          call: () => testApp.get(listPath()).withAuth(admin),
        },
        {
          name: "listMyBenchInstrumentDeclarations",
          call: () => testApp.get(myListPath()).withAuth(admin),
        },
        {
          name: "getBenchInstrumentDeclaration",
          call: () => testApp.get(declarationPath(declarationId)).withAuth(admin),
        },
        {
          name: "getBenchInstrumentDeclarationRevision",
          call: () => testApp.get(revisionPath(declarationId, 1)).withAuth(admin),
        },
        {
          name: "createBenchInstrumentDeclaration",
          call: () =>
            testApp
              .post(createPath())
              .withAuth(admin)
              .send({ ...LAMP_SUPPLY, organizationId }),
        },
        {
          name: "updateBenchInstrumentDeclaration",
          call: () =>
            testApp
              .put(updatePath(declarationId))
              .withAuth(admin)
              .send({ ...LAMP_SUPPLY, name: "Renamed" }),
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
