import { faker } from "@faker-js/faker";

import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { GetBenchInstrumentDeclarationUseCase } from "./get-bench-instrument-declaration";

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

describe("GetBenchInstrumentDeclarationUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetBenchInstrumentDeclarationUseCase;
  let author: string;
  let organizationId: string;
  let declarationId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    useCase = testApp.module.get(GetBenchInstrumentDeclarationUseCase);

    author = await testApp.createTestUser({ name: "Bench Operator" });
    organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, author);
    const repository = testApp.module.get(IotBenchInstrumentDeclarationRepository);
    const created = await repository.create(LAMP_SUPPLY, author, organizationId);
    assertSuccess(created);
    declarationId = created.value.id;
    assertSuccess(
      await repository.addRevision(declarationId, { ...LAMP_SUPPLY, name: "Renamed" }, author),
    );
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("returns the latest revision and every revision, newest first, to a member", async () => {
    const member = await testApp.createTestUser({ name: "Lab Member" });
    await testApp.addOrganizationMember(organizationId, member);

    const found = await useCase.execute(declarationId, member);
    assertSuccess(found);

    expect(found.value.latestRevision).toMatchObject({ revision: 2, name: "Renamed" });
    expect(found.value.revisions.map(({ revision }) => revision)).toEqual([2, 1]);
    expect(found.value.revisions[1].createdBy).toBe(author);
  });

  it("refuses a stranger, a member of another organization and an unknown id alike", async () => {
    const stranger = await testApp.createTestUser({ name: "Otto Outsider" });
    const otherMember = await testApp.createTestUser({ name: "Other Lab" });
    await testApp.addOrganizationMember(await testApp.createOrganization(), otherMember);

    const refusals = await Promise.all([
      useCase.execute(declarationId, stranger),
      useCase.execute(declarationId, otherMember),
      useCase.execute(faker.string.uuid(), otherMember),
    ]);

    const errors = refusals.map((result) => {
      assertFailure(result);
      return { statusCode: result.error.statusCode, message: result.error.message };
    });
    expect(errors[0]).toEqual({
      statusCode: 404,
      message: "Bench instrument declaration not found",
    });
    expect(errors[1]).toEqual(errors[0]);
    expect(errors[2]).toEqual(errors[0]);
  });
});
