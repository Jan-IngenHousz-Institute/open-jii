import { FEATURE_FLAGS } from "@repo/analytics";
import { organizationMembers, organizations } from "@repo/database";

import { AuthorizationService } from "../../../authorization/authorization.service";
import { TestHarness } from "../../../test/test-harness";
import { AnalyticsAdapter } from "./analytics.adapter";
import { AnalyticsConfigService } from "./services/config/config.service";
import { FlagsService } from "./services/flags/flags.service";

describe("AnalyticsAdapter", () => {
  const testApp = TestHarness.App;
  let adapter: AnalyticsAdapter;
  let flagsService: FlagsService;
  let authorizationService: AuthorizationService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    adapter = testApp.module.get(AnalyticsAdapter);
    flagsService = testApp.module.get(FlagsService);
    authorizationService = testApp.module.get(AuthorizationService);
    vi.spyOn(flagsService, "isInitialized").mockReturnValue(true);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function joinNewOrganization(userId: string) {
    const [org] = await testApp.database
      .insert(organizations)
      .values({ name: `Org ${crypto.randomUUID()}`, slug: `org-${crypto.randomUUID()}` })
      .returning();
    await testApp.database
      .insert(organizationMembers)
      .values({ organizationId: org.id, userId, role: "member" });
    return org.id;
  }

  describe("isFeatureFlagEnabled", () => {
    it("should send a signed-in user's email and memberships with the evaluation", async () => {
      const email = "flag-member@example.com";
      const userId = await testApp.createTestUser({ email });
      const firstOrgId = await joinNewOrganization(userId);
      const secondOrgId = await joinNewOrganization(userId);
      const flagsServiceSpy = vi
        .spyOn(flagsService, "isFeatureFlagEnabled")
        .mockResolvedValue(true);

      const result = await adapter.isFeatureFlagEnabled(FEATURE_FLAGS.EXPERIMENT_DELETION, {
        id: userId,
        email,
      });

      expect(result).toBe(true);
      expect(flagsServiceSpy).toHaveBeenCalledWith(FEATURE_FLAGS.EXPERIMENT_DELETION, email, {
        email,
        organization_ids: [firstOrgId, secondOrgId].sort().join(","),
      });
    });

    it("should fall back to the user id when the user has no email", async () => {
      const userId = await testApp.createTestUser({});
      const flagsServiceSpy = vi
        .spyOn(flagsService, "isFeatureFlagEnabled")
        .mockResolvedValue(false);

      await adapter.isFeatureFlagEnabled(FEATURE_FLAGS.MACRO_DELETION, { id: userId, email: "" });

      expect(flagsServiceSpy).toHaveBeenCalledWith(FEATURE_FLAGS.MACRO_DELETION, userId, {
        organization_ids: "",
      });
    });

    it("should evaluate without memberships when they cannot be read", async () => {
      const email = "flag-lookup-failure@example.com";
      const userId = await testApp.createTestUser({ email });
      vi.spyOn(authorizationService, "listMemberOrganizationIds").mockRejectedValue(
        new Error("database unavailable"),
      );
      const flagsServiceSpy = vi
        .spyOn(flagsService, "isFeatureFlagEnabled")
        .mockResolvedValue(true);

      const result = await adapter.isFeatureFlagEnabled(FEATURE_FLAGS.EXPERIMENT_DELETION, {
        id: userId,
        email,
      });

      expect(result).toBe(true);
      expect(flagsServiceSpy).toHaveBeenCalledWith(FEATURE_FLAGS.EXPERIMENT_DELETION, email, {
        email,
        organization_ids: "",
      });
    });

    it("should read a user's memberships once for repeated flag checks", async () => {
      const email = "flag-membership-cache@example.com";
      const userId = await testApp.createTestUser({ email });
      const orgId = await joinNewOrganization(userId);
      const lookupSpy = vi.spyOn(authorizationService, "listMemberOrganizationIds");
      const flagsServiceSpy = vi
        .spyOn(flagsService, "isFeatureFlagEnabled")
        .mockResolvedValue(true);

      await adapter.isFeatureFlagEnabled(FEATURE_FLAGS.EXPERIMENT_DELETION, { id: userId, email });
      await adapter.isFeatureFlagEnabled(FEATURE_FLAGS.MACRO_DELETION, { id: userId, email });

      expect(lookupSpy).toHaveBeenCalledOnce();
      expect(flagsServiceSpy).toHaveBeenLastCalledWith(FEATURE_FLAGS.MACRO_DELETION, email, {
        email,
        organization_ids: orgId,
      });
    });

    it("should drop the oldest cached memberships once the cache is full", async () => {
      const lookupSpy = vi
        .spyOn(authorizationService, "listMemberOrganizationIds")
        .mockResolvedValue([]);
      vi.spyOn(flagsService, "isFeatureFlagEnabled").mockResolvedValue(false);
      const userIds = Array.from({ length: 5_001 }, (_, i) => `cache-evict-${i}`);

      for (const id of userIds) {
        await adapter.isFeatureFlagEnabled(FEATURE_FLAGS.MACRO_DELETION, { id, email: "" });
      }
      await adapter.isFeatureFlagEnabled(FEATURE_FLAGS.MACRO_DELETION, {
        id: "cache-evict-0",
        email: "",
      });

      expect(lookupSpy).toHaveBeenCalledTimes(5_002);
    });

    it("should skip the membership lookup while PostHog is not configured", async () => {
      const userId = await testApp.createTestUser({});
      vi.spyOn(flagsService, "isInitialized").mockReturnValue(false);
      const lookupSpy = vi.spyOn(authorizationService, "listMemberOrganizationIds");
      vi.spyOn(flagsService, "isFeatureFlagEnabled").mockResolvedValue(false);

      await adapter.isFeatureFlagEnabled(FEATURE_FLAGS.MACRO_DELETION, { id: userId, email: "" });

      expect(lookupSpy).not.toHaveBeenCalled();
    });

    it("should handle errors from flags service", async () => {
      const userId = await testApp.createTestUser({});
      const flagsServiceSpy = vi
        .spyOn(flagsService, "isFeatureFlagEnabled")
        .mockRejectedValue(new Error("Service error"));

      await expect(
        adapter.isFeatureFlagEnabled(FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING, {
          id: userId,
          email: "flag-error@example.com",
        }),
      ).rejects.toThrow("Service error");

      expect(flagsServiceSpy).toHaveBeenCalledOnce();
    });
  });

  describe("isFeatureFlagEnabledIfKnown", () => {
    it("asks for the user as isFeatureFlagEnabled does, and passes on an evaluation that failed", async () => {
      const email = "flag-unknown@example.com";
      const userId = await testApp.createTestUser({ email });
      const organizationId = await joinNewOrganization(userId);
      const flagsServiceSpy = vi
        .spyOn(flagsService, "isFeatureFlagEnabledIfKnown")
        .mockResolvedValue(null);

      const result = await adapter.isFeatureFlagEnabledIfKnown(
        FEATURE_FLAGS.STORE_EXPERIMENT_READS,
        { id: userId, email },
      );

      expect(result).toBeNull();
      expect(flagsServiceSpy).toHaveBeenCalledWith(FEATURE_FLAGS.STORE_EXPERIMENT_READS, email, {
        email,
        organization_ids: organizationId,
      });
    });
  });

  describe("isEnvironmentFeatureFlagEnabled", () => {
    it("evaluates every read under one id, with the environment as its only property", async () => {
      const environment = testApp.module.get(AnalyticsConfigService).environment;
      // The stale-tolerant read, so a lapsed answer never holds a read up on PostHog.
      const flagsServiceSpy = vi
        .spyOn(flagsService, "isFeatureFlagEnabledOrStale")
        .mockResolvedValue(true);

      const first = await adapter.isEnvironmentFeatureFlagEnabled(
        FEATURE_FLAGS.STORE_EXPERIMENT_READS,
      );
      const second = await adapter.isEnvironmentFeatureFlagEnabled(
        FEATURE_FLAGS.STORE_EXPERIMENT_READS,
      );

      expect([first, second]).toEqual([true, true]);
      expect(flagsServiceSpy).toHaveBeenNthCalledWith(
        1,
        FEATURE_FLAGS.STORE_EXPERIMENT_READS,
        "openjii-backend",
        { environment },
      );
      expect(flagsServiceSpy.mock.calls[1]).toEqual(flagsServiceSpy.mock.calls[0]);
    });
  });
});
