import { faker } from "@faker-js/faker";

import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { UpdateBenchInstrumentDeclarationUseCase } from "./update-bench-instrument-declaration";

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
  safeCommand: "OUTP OFF",
};

describe("UpdateBenchInstrumentDeclarationUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: UpdateBenchInstrumentDeclarationUseCase;
  let organizationId: string;
  let declarationId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    useCase = testApp.module.get(UpdateBenchInstrumentDeclarationUseCase);

    const author = await testApp.createTestUser({ name: "Bench Operator" });
    organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, author, "owner");
    const created = await testApp.module
      .get(IotBenchInstrumentDeclarationRepository)
      .create(LAMP_SUPPLY, author, organizationId);
    assertSuccess(created);
    declarationId = created.value.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  // A plain member, not an admin: the lab's bench operators keep their instruments current.
  it("stores a member's change as the next revision", async () => {
    const member = await testApp.createTestUser({ name: "Lab Member" });
    await testApp.addOrganizationMember(organizationId, member, "member");

    const updated = await useCase.execute(
      declarationId,
      { ...LAMP_SUPPLY, baudRate: 115200 },
      member,
    );
    assertSuccess(updated);

    expect(updated.value.latestRevision).toMatchObject({
      revision: 2,
      baudRate: 115200,
      createdBy: member,
    });
  });

  it("returns the latest revision unchanged for content equal to it", async () => {
    const member = await testApp.createTestUser({ name: "Lab Member" });
    await testApp.addOrganizationMember(organizationId, member);

    const updated = await useCase.execute(declarationId, LAMP_SUPPLY, member);
    assertSuccess(updated);

    expect(updated.value.latestRevision.revision).toBe(1);
  });

  // A stranger learns nothing, not even that the declaration exists.
  it("refuses a stranger, a member of another organization and an unknown id alike", async () => {
    const stranger = await testApp.createTestUser({ name: "Otto Outsider" });
    const otherMember = await testApp.createTestUser({ name: "Other Lab" });
    await testApp.addOrganizationMember(await testApp.createOrganization(), otherMember);

    const refusals = await Promise.all([
      useCase.execute(declarationId, LAMP_SUPPLY, stranger),
      useCase.execute(declarationId, LAMP_SUPPLY, otherMember),
      useCase.execute(faker.string.uuid(), LAMP_SUPPLY, otherMember),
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
