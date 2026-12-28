import { AuthorizationService } from "../../../authorization/authorization.service";
import { TestHarness } from "../../../test/test-harness";
import { ExportAnonymityPolicy } from "./export-anonymity-policy";

describe("ExportAnonymityPolicy", () => {
  const testApp = TestHarness.App;
  let policy: ExportAnonymityPolicy;
  let authorizationService: AuthorizationService;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({});
    policy = testApp.module.get(ExportAnonymityPolicy);
    authorizationService = testApp.module.get(AuthorizationService);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("says yes without asking the authorizer when the experiment does not anonymize", async () => {
    const { experiment } = await testApp.createExperiment({
      name: "Open",
      userId,
      anonymizeContributors: false,
    });
    const canSpy = vi.spyOn(authorizationService, "can");

    const result = await policy.mayHaveNamedExports(experiment, userId);

    expect(result).toBe(true);
    expect(canSpy).not.toHaveBeenCalled();
  });

  it("follows manage access when the experiment anonymizes and the caller manages it", async () => {
    const { experiment } = await testApp.createExperiment({
      name: "Anonymised",
      userId,
      anonymizeContributors: true,
    });

    const result = await policy.mayHaveNamedExports(experiment, userId);

    expect(result).toBe(true);
  });

  it("refuses when the experiment anonymizes and the caller cannot manage it", async () => {
    const owner = await testApp.createTestUser({});
    const { experiment } = await testApp.createExperiment({
      name: "Anonymised",
      userId: owner,
      anonymizeContributors: true,
    });
    await testApp.addExperimentCollaborator(experiment.id, userId);

    const result = await policy.mayHaveNamedExports(experiment, userId);

    expect(result).toBe(false);
  });

  it("allows a directly-granted admin on an anonymizing experiment", async () => {
    const owner = await testApp.createTestUser({});
    const { experiment } = await testApp.createExperiment({
      name: "Anonymised",
      userId: owner,
      anonymizeContributors: true,
    });
    await testApp.addExperimentAdmin(experiment.id, userId);

    const result = await policy.mayHaveNamedExports(experiment, userId);

    expect(result).toBe(true);
  });
});
