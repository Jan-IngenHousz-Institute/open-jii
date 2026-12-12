import {
  eq,
  experimentDashboards,
  experimentVisualizations,
  experiments,
  organizationMembers,
  resourceGrants,
  teams,
  teamMembers,
} from "@repo/database";

import { AuthorizationService } from "../../../authorization/authorization.service";
import { assertSuccess } from "../../../common/utils/fp-utils";
import { GlobalSearchRepository } from "../../../search/core/repositories/global-search.repository";
import { TestHarness } from "../../../test/test-harness";

describe("experiment child search access parity", () => {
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

  it("matches AuthorizationService.can for every user and child, except archived experiments", async () => {
    const userIds = {
      owner: await testApp.createTestUser(),
      outsider: await testApp.createTestUser(),
      orgMember: await testApp.createTestUser(),
      orgAdmin: await testApp.createTestUser(),
      orgMultiRole: await testApp.createTestUser(),
      orgUnknownRole: await testApp.createTestUser(),
      orgNonReadRole: await testApp.createTestUser(),
      unknownGrantRole: await testApp.createTestUser(),
      unknownTeamGrantRole: await testApp.createTestUser(),
      unknownOrgGrantRole: await testApp.createTestUser(),
      multiGrantRole: await testApp.createTestUser(),
      userGrant: await testApp.createTestUser(),
      teamGrant: await testApp.createTestUser(),
      orgGrant: await testApp.createTestUser(),
      noOrganization: await testApp.createTestUser(),
      formerCreator: await testApp.createTestUser(),
    };
    const owningOrgId = await testApp.createOrganization();
    const outsideOrgId = await testApp.createOrganization();
    const teamOrgId = await testApp.createOrganization();
    const granteeOrgId = await testApp.createOrganization();
    const deniedGranteeOrgId = await testApp.createOrganization();
    for (const [userId, role] of [
      [userIds.owner, "owner"],
      [userIds.orgMember, "member"],
      [userIds.orgAdmin, "admin"],
      [userIds.orgMultiRole, "member,admin"],
      [userIds.orgUnknownRole, "custom-role"],
      [userIds.orgNonReadRole, "viewer"],
    ]) {
      await testApp.database
        .insert(organizationMembers)
        .values({ organizationId: owningOrgId, userId, role });
    }
    await testApp.addOrganizationMember(outsideOrgId, userIds.outsider, "member");
    await testApp.addOrganizationMember(teamOrgId, userIds.teamGrant, "member");
    await testApp.addOrganizationMember(granteeOrgId, userIds.orgGrant, "member");
    await testApp.addOrganizationMember(teamOrgId, userIds.unknownTeamGrantRole, "member");
    await testApp.addOrganizationMember(deniedGranteeOrgId, userIds.unknownOrgGrantRole, "member");
    const [deniedTeam] = await testApp.database
      .insert(teams)
      .values({
        organizationId: teamOrgId,
        name: `Team ${crypto.randomUUID()}`,
      })
      .returning();
    await testApp.database
      .insert(teamMembers)
      .values({ teamId: deniedTeam.id, userId: userIds.unknownTeamGrantRole });
    const [team] = await testApp.database
      .insert(teams)
      .values({
        organizationId: teamOrgId,
        name: `Team ${crypto.randomUUID()}`,
      })
      .returning();
    await testApp.database
      .insert(teamMembers)
      .values({ teamId: team.id, userId: userIds.teamGrant });

    const token = crypto.randomUUID().replaceAll("-", "");
    const fixtures: {
      kind: string;
      experiment: { id: string };
      dashboard: { id: string };
      visualization: { id: string };
    }[] = [];
    for (const kind of [
      "private",
      "user",
      "team",
      "org",
      "public",
      "archived",
      "no-org",
      "former-creator",
    ] as const) {
      const { experiment } = await testApp.createExperiment({
        name: `Experiment ${kind} ${token}`,
        userId: kind === "former-creator" ? userIds.formerCreator : userIds.owner,
        organizationId: owningOrgId,
        visibility: kind === "public" ? "public" : "private",
        status: kind === "archived" ? "archived" : "active",
      });
      if (kind === "no-org") {
        await testApp.database
          .update(experiments)
          .set({ organizationId: null })
          .where(eq(experiments.id, experiment.id));
        await testApp.addResourceGrant({
          resourceType: "experiment",
          resourceId: experiment.id,
          granteeType: "user",
          granteeId: userIds.noOrganization,
          role: "viewer",
        });
      }
      const grantee =
        kind === "user"
          ? { granteeType: "user" as const, granteeId: userIds.userGrant }
          : kind === "team"
            ? { granteeType: "team" as const, granteeId: team.id }
            : kind === "org"
              ? { granteeType: "organization" as const, granteeId: granteeOrgId }
              : null;
      if (grantee) {
        await testApp.addResourceGrant({
          resourceType: "experiment",
          resourceId: experiment.id,
          role: "viewer",
          ...grantee,
        });
      }
      if (kind === "user") {
        for (const [granteeId, role] of [
          [userIds.unknownGrantRole, "custom-role"],
          [userIds.multiGrantRole, "custom-role, viewer"],
          [userIds.orgNonReadRole, "viewer"],
        ]) {
          await testApp.database.insert(resourceGrants).values({
            resourceType: "experiment",
            resourceId: experiment.id,
            granteeType: "user",
            granteeId,
            role,
          });
        }
      }
      const deniedGrantee =
        kind === "team"
          ? { granteeType: "team" as const, granteeId: deniedTeam.id }
          : kind === "org"
            ? { granteeType: "organization" as const, granteeId: deniedGranteeOrgId }
            : null;
      if (deniedGrantee) {
        await testApp.database.insert(resourceGrants).values({
          resourceType: "experiment",
          resourceId: experiment.id,
          role: "custom-role",
          ...deniedGrantee,
        });
      }
      const name = `Canopy ${token}`;
      const [dashboard] = await testApp.database
        .insert(experimentDashboards)
        .values({
          experimentId: experiment.id,
          name,
          createdBy: userIds.owner,
        })
        .returning({ id: experimentDashboards.id });
      const [visualization] = await testApp.database
        .insert(experimentVisualizations)
        .values({
          experimentId: experiment.id,
          name,
          createdBy: userIds.owner,
          chartFamily: "basic",
          chartType: "bar",
          config: {},
          dataConfig: {},
        })
        .returning({ id: experimentVisualizations.id });
      fixtures.push({ kind, experiment, dashboard, visualization });
    }

    const authz = testApp.module.get(AuthorizationService);
    const repository = testApp.module.get(GlobalSearchRepository);
    const accessReasons = new Set<string>();
    for (const [userKind, userId] of Object.entries(userIds)) {
      const matches = await repository.search(userId, token, 32, false, {
        types: ["dashboard", "visualization"],
      });
      assertSuccess(matches);
      for (const fixture of fixtures) {
        const decision = await authz.can(userId, {
          resourceType: "experiment",
          resourceId: fixture.experiment.id,
          action: "read",
        });
        accessReasons.add(decision.reason);
        const expected = decision.allow && fixture.kind !== "archived";
        for (const kind of ["dashboard", "visualization"] as const) {
          expect(
            matches.value.some((row) => row.type === kind && row.id === fixture[kind].id),
            `${userKind} / ${fixture.kind} / ${kind}`,
          ).toBe(expected);
        }
      }
    }
    expect(accessReasons).toEqual(
      new Set([
        "org-role",
        "resource-grant:user",
        "resource-grant:team",
        "resource-grant:org",
        "public",
        "forbidden",
      ]),
    );
  });

  describe.each(["dashboard", "visualization"] as const)("%s search", (type) => {
    let testUserId: string;
    let anotherUserId: string;
    let testExperimentId: string;

    beforeEach(async () => {
      testUserId = await testApp.createTestUser();
      anotherUserId = await testApp.createTestUser();
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment",
        userId: testUserId,
      });
      testExperimentId = experiment.id;
    });

    function search(term: string, userId: string, limit: number) {
      return testApp.module
        .get(GlobalSearchRepository)
        .search(userId, term, limit, false, { types: [type] });
    }

    async function insertSearchRow(
      experimentId: string,
      name: string,
      description: string | null = null,
    ) {
      const row = { experimentId, name, description, createdBy: testUserId };
      const db = testApp.database;
      const [saved] =
        type === "dashboard"
          ? await db
              .insert(experimentDashboards)
              .values(row)
              .returning({ id: experimentDashboards.id })
          : await db
              .insert(experimentVisualizations)
              .values({
                ...row,
                chartFamily: "basic",
                chartType: "bar",
                config: {},
                dataConfig: {},
              })
              .returning({ id: experimentVisualizations.id });
      return saved;
    }

    it("matches the title and returns the experiment, subtitle and score without the vector", async () => {
      const name = `Canopy ${crypto.randomUUID().replaceAll("-", "")}`;
      const row = await insertSearchRow(testExperimentId, name, "Subtitle only");
      const result = await search(name, testUserId, 20);
      assertSuccess(result);
      expect(result.value).toHaveLength(1);
      const { score, ...entry } = result.value[0];
      expect(score).toBeGreaterThan(0);
      expect(entry).toEqual({
        id: row.id,
        type,
        title: name,
        subtitle: "Subtitle only",
        meta: null,
        parent: { type: "experiment", id: testExperimentId, title: "Test Experiment" },
      });
      const descriptionOnly = await search("Subtitle only", testUserId, 20);
      assertSuccess(descriptionOnly);
      expect(descriptionOnly.value.map((entry) => entry.id)).not.toContain(row.id);
    });

    it("hides a private experiment from an outsider until a read grant exists", async () => {
      const name = `Private ${crypto.randomUUID().replaceAll("-", "")}`;
      const row = await insertSearchRow(testExperimentId, name);
      const hidden = await search(name, anotherUserId, 20);
      assertSuccess(hidden);
      expect(hidden.value).toEqual([]);
      await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: testExperimentId,
        granteeType: "user",
        granteeId: anotherUserId,
        role: "viewer",
      });
      const visible = await search(name, anotherUserId, 20);
      assertSuccess(visible);
      expect(visible.value.map((entry) => entry.id)).toEqual([row.id]);
    });

    it("hides archived experiments even from an experiment admin", async () => {
      const name = `Archived ${crypto.randomUUID().replaceAll("-", "")}`;
      await insertSearchRow(testExperimentId, name);
      await testApp.database
        .update(experiments)
        .set({ status: "archived" })
        .where(eq(experiments.id, testExperimentId));
      await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: testExperimentId,
        granteeType: "user",
        granteeId: anotherUserId,
        role: "admin",
      });
      for (const userId of [testUserId, anotherUserId]) {
        const result = await search(name, userId, 20);
        assertSuccess(result);
        expect(result.value).toEqual([]);
      }
    });

    it("returns only the public row when public and private experiments share a title", async () => {
      const name = `Shared ${crypto.randomUUID().replaceAll("-", "")}`;
      const { experiment } = await testApp.createExperiment({
        name: `Public ${crypto.randomUUID()}`,
        userId: testUserId,
        visibility: "public",
      });
      await insertSearchRow(testExperimentId, name);
      const publicRow = await insertSearchRow(experiment.id, name);
      const result = await search(name, anotherUserId, 20);
      assertSuccess(result);
      expect(result.value.map((entry) => entry.id)).toEqual([publicRow.id]);
    });

    it("orders equal matches by the experiment relationship and then id, respecting the limit", async () => {
      const name = `Ranking ${crypto.randomUUID().replaceAll("-", "")}`;
      const { experiment } = await testApp.createExperiment({
        name: `Public ${crypto.randomUUID()}`,
        userId: anotherUserId,
        visibility: "public",
      });
      await insertSearchRow(experiment.id, name);
      const owned = await insertSearchRow(testExperimentId, name);
      const ownedSecond = await insertSearchRow(testExperimentId, name);
      const result = await search(name, testUserId, 2);
      assertSuccess(result);
      expect(result.value.map((entry) => entry.id)).toEqual([owned.id, ownedSecond.id].sort());
    });
  });
});
