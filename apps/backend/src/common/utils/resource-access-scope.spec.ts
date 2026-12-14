import { and, eq, experiments, resourceGrants } from "@repo/database";

import { TestHarness } from "../../test/test-harness";
import {
  accessibleResourceCondition,
  readingResourceCondition,
  resourceRoleExpression,
  resourceTierExpression,
} from "./resource-access-scope";

describe("resourceRoleExpression", () => {
  const testApp = TestHarness.App;
  let testUserId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function roleOf(experimentId: string, userId: string | undefined) {
    const [row] = await testApp.database
      .select({
        role: resourceRoleExpression({
          database: testApp.database,
          resourceType: "experiment",
          resourceIdColumn: experiments.id,
          organizationIdColumn: experiments.organizationId,
          userId,
        }),
      })
      .from(experiments)
      .where(eq(experiments.id, experimentId));
    return row.role;
  }

  it("is null for every row when there is no caller", async () => {
    const { experiment } = await testApp.createExperiment({
      name: "Owned by someone",
      userId: testUserId,
    });

    expect(await roleOf(experiment.id, undefined)).toBeNull();
  });

  it("names the role the caller holds", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Own work", userId: testUserId });

    expect(await roleOf(experiment.id, testUserId)).toBe("owner");
  });

  it("is null for a caller who reaches the row only because it is public", async () => {
    const otherUserId = await testApp.createTestUser({});
    const { experiment } = await testApp.createExperiment({
      name: "Public",
      userId: otherUserId,
      visibility: "public",
    });

    expect(await roleOf(experiment.id, testUserId)).toBeNull();
  });
});

describe("readingResourceCondition", () => {
  const testApp = TestHarness.App;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  function conditionFor(userId: string | undefined) {
    return readingResourceCondition({
      database: testApp.database,
      resourceType: "experiment",
      resourceIdColumn: experiments.id,
      organizationIdColumn: experiments.organizationId,
      userId,
    });
  }

  it("is undefined when there is no caller", () => {
    expect(conditionFor(undefined)).toBeUndefined();
  });

  it("is undefined for an empty caller id", () => {
    expect(conditionFor("")).toBeUndefined();
  });

  it("keeps search visibility, read permissions and tiers equal to the correlated checks", async () => {
    const userId = await testApp.createTestUser({});
    const createdBy = await testApp.createTestUser({});
    const org = await testApp.createOrganization();
    await testApp.addOrganizationMember(org, userId);
    const team = await testApp.createTeam(org);
    await testApp.addTeamMember(team, userId);

    const common = { createdBy, visibility: "private" as const };
    const noOrg = crypto.randomUUID();
    const orgGrant = crypto.randomUUID();
    const teamGrant = crypto.randomUUID();
    const shared = crypto.randomUUID();
    const unknownRole = crypto.randomUUID();
    await testApp.database.insert(experiments).values([
      { ...common, id: noOrg, name: "No organization" },
      { ...common, name: "Public", visibility: "public" },
      { ...common, name: "Owning organization", organizationId: org },
      { ...common, name: "Author", createdBy: userId, organizationId: org },
      { ...common, id: orgGrant, name: "Organization grant" },
      { ...common, id: teamGrant, name: "Team grant" },
      { ...common, id: shared, name: "Overlapping grants" },
      { ...common, id: unknownRole, name: "Unrecognized role" },
    ]);
    const grant = { resourceType: "experiment" as const, role: "viewer" };
    const userGrant = { ...grant, granteeType: "user" as const, granteeId: userId };
    await testApp.database.insert(resourceGrants).values([
      { ...userGrant, resourceId: noOrg, resourceType: "macro" },
      { ...grant, resourceId: orgGrant, granteeType: "organization", granteeId: org },
      { ...grant, resourceId: teamGrant, granteeType: "team", granteeId: team },
      { ...userGrant, resourceId: shared },
      { ...grant, resourceId: shared, granteeType: "team", granteeId: team },
      { ...grant, resourceId: shared, granteeType: "organization", granteeId: org },
      { ...userGrant, resourceId: unknownRole, role: "member" },
    ]);

    const evaluate = (forSearch: boolean) => {
      const scope = {
        database: testApp.database,
        resourceType: "experiment" as const,
        resourceIdColumn: experiments.id,
        organizationIdColumn: experiments.organizationId,
        visibilityColumn: experiments.visibility,
        createdByColumn: experiments.createdBy,
        userId,
        forSearch,
      };
      const visible = accessibleResourceCondition(scope);
      const readGrantOrMembership = readingResourceCondition(scope);
      if (!visible || !readGrantOrMembership) throw new Error("Expected an authenticated scope");
      return testApp.database
        .select({
          name: experiments.name,
          visible,
          readGrantOrMembership,
          tier: resourceTierExpression(scope),
        })
        .from(experiments)
        .orderBy(experiments.name);
    };

    const search = await evaluate(true);
    expect(search).toEqual(await evaluate(false));
    expect(search).toEqual([
      { name: "Author", visible: true, readGrantOrMembership: true, tier: 3 },
      { name: "No organization", visible: false, readGrantOrMembership: false, tier: 0 },
      { name: "Organization grant", visible: true, readGrantOrMembership: true, tier: 1 },
      { name: "Overlapping grants", visible: true, readGrantOrMembership: true, tier: 2 },
      { name: "Owning organization", visible: true, readGrantOrMembership: true, tier: 1 },
      { name: "Public", visible: true, readGrantOrMembership: false, tier: 0 },
      { name: "Team grant", visible: true, readGrantOrMembership: true, tier: 2 },
      { name: "Unrecognized role", visible: true, readGrantOrMembership: false, tier: 2 },
    ]);
  });

  it("admits an experiment the caller can read through a relationship", async () => {
    const userId = await testApp.createTestUser({});
    const { experiment } = await testApp.createExperiment({ name: "Own work", userId });
    const condition = conditionFor(userId);

    expect(condition).toBeDefined();
    const rows = await testApp.database
      .select({ id: experiments.id })
      .from(experiments)
      .where(and(eq(experiments.id, experiment.id), condition));
    expect(rows).toEqual([{ id: experiment.id }]);
  });
});
