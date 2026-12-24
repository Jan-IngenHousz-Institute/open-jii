import { faker } from "@faker-js/faker";

import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { GetBenchInstrumentDeclarationRevisionUseCase } from "./get-bench-instrument-declaration-revision";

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

describe("GetBenchInstrumentDeclarationRevisionUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetBenchInstrumentDeclarationRevisionUseCase;
  let organizationId: string;
  let declarationId: string;
  let member: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    useCase = testApp.module.get(GetBenchInstrumentDeclarationRevisionUseCase);

    member = await testApp.createTestUser({ name: "Bench Operator" });
    organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, member);
    const repository = testApp.module.get(IotBenchInstrumentDeclarationRepository);
    const created = await repository.create(LAMP_SUPPLY, member, organizationId);
    assertSuccess(created);
    declarationId = created.value.id;
    assertSuccess(
      await repository.addRevision(
        declarationId,
        { ...LAMP_SUPPLY, safeCommand: "CURR 0" },
        member,
      ),
    );
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("returns an earlier revision exactly as it was stored", async () => {
    const found = await useCase.execute(declarationId, 1, member);
    assertSuccess(found);

    expect(found.value).toMatchObject({ ...LAMP_SUPPLY, declarationId, revision: 1 });
  });

  it("refuses a revision number the declaration has not reached", async () => {
    const found = await useCase.execute(declarationId, 3, member);
    assertFailure(found);

    expect(found.error.statusCode).toBe(404);
    expect(found.error.message).toBe("Bench instrument declaration revision not found");
  });

  it("refuses a stranger, a member of another organization and an unknown id alike", async () => {
    const stranger = await testApp.createTestUser({ name: "Otto Outsider" });
    const otherMember = await testApp.createTestUser({ name: "Other Lab" });
    await testApp.addOrganizationMember(await testApp.createOrganization(), otherMember);

    const refusals = await Promise.all([
      useCase.execute(declarationId, 1, stranger),
      useCase.execute(declarationId, 1, otherMember),
      useCase.execute(faker.string.uuid(), 1, otherMember),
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
