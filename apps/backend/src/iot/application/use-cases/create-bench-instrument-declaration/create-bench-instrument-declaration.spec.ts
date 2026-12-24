import type { CreateBenchInstrumentDeclarationBody } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

import { assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { CreateBenchInstrumentDeclarationUseCase } from "./create-bench-instrument-declaration";

const LAMP_SUPPLY: CreateBenchInstrumentDeclarationBody = {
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

describe("CreateBenchInstrumentDeclarationUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: CreateBenchInstrumentDeclarationUseCase;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(CreateBenchInstrumentDeclarationUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("stores the declaration in the organization the body names, as revision 1", async () => {
    const organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, userId);

    const created = await useCase.execute({ ...LAMP_SUPPLY, organizationId }, userId);
    assertSuccess(created);

    expect(created.value.organizationId).toBe(organizationId);
    expect(created.value.latestRevision).toMatchObject({
      revision: 1,
      createdBy: userId,
      name: "Rigol lamp supply",
    });
    expect(created.value.latestRevision).not.toHaveProperty("organizationId");
  });

  it("stores it in the creator's personal organization when the body names none", async () => {
    const created = await useCase.execute(LAMP_SUPPLY, userId);
    assertSuccess(created);

    expect(created.value.organizationId).toBe(await testApp.personalOrganizationId(userId));
  });
});
