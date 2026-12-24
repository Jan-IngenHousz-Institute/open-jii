import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";

import { assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotBenchInstrumentDeclarationRepository } from "../../../core/repositories/iot-bench-instrument-declaration.repository";
import { ListMyBenchInstrumentDeclarationsUseCase } from "./list-my-bench-instrument-declarations";

const PAR_REFERENCE: BenchInstrumentDeclarationContent = {
  name: "Lab PAR reference",
  identityCommand: "id",
  identityText: "PARREF",
  baudRate: 115200,
  lineEnding: "lf",
  setpoints: [],
  readings: [{ name: "par", unit: "umol/m2/s", command: "par", pattern: "^PAR=([0-9.]+)$" }],
  isReference: true,
  safeCommand: "idle",
};

describe("ListMyBenchInstrumentDeclarationsUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ListMyBenchInstrumentDeclarationsUseCase;
  let repository: IotBenchInstrumentDeclarationRepository;
  let organizationId: string;
  let declarationId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    useCase = testApp.module.get(ListMyBenchInstrumentDeclarationsUseCase);
    repository = testApp.module.get(IotBenchInstrumentDeclarationRepository);

    const author = await testApp.createTestUser({ name: "Bench Operator" });
    organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, author);
    const created = await repository.create(PAR_REFERENCE, author, organizationId);
    assertSuccess(created);
    declarationId = created.value.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("lists a member the declarations of their organizations", async () => {
    const member = await testApp.createTestUser({ name: "Lab Member" });
    await testApp.addOrganizationMember(organizationId, member);

    const listed = await useCase.execute(member);
    assertSuccess(listed);

    expect(listed.value.map(({ id }) => id)).toEqual([declarationId]);
    expect(listed.value[0].organizationId).toBe(organizationId);
  });

  it("lists nothing to a stranger or a member of another organization", async () => {
    const stranger = await testApp.createTestUser({ name: "Otto Outsider" });
    const otherMember = await testApp.createTestUser({ name: "Other Lab" });
    await testApp.addOrganizationMember(await testApp.createOrganization(), otherMember);

    for (const userId of [stranger, otherMember]) {
      const listed = await useCase.execute(userId);
      assertSuccess(listed);
      expect(listed.value).toEqual([]);
    }
  });
});
