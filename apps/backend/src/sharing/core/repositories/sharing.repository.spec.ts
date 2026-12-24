import type { SharingResourceType } from "@repo/api/domains/sharing/sharing.schema";
import {
  and,
  deviceGroupMembers,
  deviceGroups,
  eq,
  experimentDevices,
  iotDevices,
  macros,
  profiles,
  resourceGrants,
} from "@repo/database";

import { AuthorizationService } from "../../../authorization/authorization.service";
import { assertFailure, assertSuccess } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { SharingRepository } from "./sharing.repository";

describe("SharingRepository", () => {
  const testApp = TestHarness.App;
  let repository: SharingRepository;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    repository = testApp.module.get(SharingRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("listAdminIds", () => {
    const builders: Record<
      "macro" | "device_group",
      (organizationId: string, createdBy: string) => Promise<string>
    > = {
      macro: async (organizationId, createdBy) =>
        (await testApp.createMacro({ name: "Admins macro", createdBy, organizationId })).id,
      device_group: async (organizationId, createdBy) => {
        const [group] = await testApp.database
          .insert(deviceGroups)
          .values({ name: "Admins group", organizationId, createdBy })
          .returning();
        return group.id;
      },
    };

    async function grant(
      resourceType: SharingResourceType,
      resourceId: string,
      granteeType: "user" | "team" | "organization",
      granteeId: string,
      role: "admin" | "viewer",
    ) {
      await testApp.addResourceGrant({ resourceType, resourceId, granteeType, granteeId, role });
    }

    it.each(["macro", "device_group"] as const)(
      "returns the %s's admin grant holder and the owning org's owner, and nobody else",
      async (resourceType) => {
        const org = await testApp.createOrganization();
        const orgOwner = await testApp.createTestUser({ name: "Org Owner" });
        await testApp.addOrganizationMember(org, orgOwner, "owner");
        const orgAdmin = await testApp.createTestUser({ name: "Org Admin" });
        await testApp.addOrganizationMember(org, orgAdmin, "admin");

        const resourceId = await builders[resourceType](org, orgOwner);

        const grantAdmin = await testApp.createTestUser({ name: "Grant Admin" });
        await grant(resourceType, resourceId, "user", grantAdmin, "admin");
        // The owner holding a grant too must not make them appear twice.
        await grant(resourceType, resourceId, "user", orgOwner, "admin");

        const viewer = await testApp.createTestUser({ name: "Viewer" });
        await grant(resourceType, resourceId, "user", viewer, "viewer");

        const team = await testApp.createTeam(org);
        const teamMember = await testApp.createTestUser({ name: "Team Member" });
        await testApp.addTeamMember(team, teamMember);
        await grant(resourceType, resourceId, "team", team, "admin");

        const otherOrg = await testApp.createOrganization();
        const otherOrgMember = await testApp.createTestUser({ name: "Other Org Member" });
        await testApp.addOrganizationMember(otherOrg, otherOrgMember, "owner");
        await grant(resourceType, resourceId, "organization", otherOrg, "admin");

        const deactivated = await testApp.createTestUser({
          name: "Deactivated Admin",
          activated: false,
        });
        await grant(resourceType, resourceId, "user", deactivated, "admin");

        const deleted = await testApp.createTestUser({
          name: "Deleted Admin",
          deletedAt: new Date(),
        });
        await grant(resourceType, resourceId, "user", deleted, "admin");

        const result = await repository.listAdminIds(resourceType, resourceId);

        assertSuccess(result);
        expect([...result.value].sort()).toEqual([grantAdmin, orgOwner].sort());
      },
    );

    it.each(["macro", "device_group"] as const)(
      "returns nobody for an ungranted %s whose personal-workspace owner has closed their account",
      async (resourceType) => {
        const gone = await testApp.createTestUser({ name: "Gone", deletedAt: new Date() });
        const workspace = await testApp.personalOrganizationId(gone);
        const resourceId = await builders[resourceType](workspace, gone);

        const result = await repository.listAdminIds(resourceType, resourceId);

        assertSuccess(result);
        expect(result.value).toEqual([]);
      },
    );
  });

  describe("listMemberIds", () => {
    const builders: Record<
      "macro" | "device_group",
      (organizationId: string, createdBy: string) => Promise<string>
    > = {
      macro: async (organizationId, createdBy) =>
        (await testApp.createMacro({ name: "Members macro", createdBy, organizationId })).id,
      device_group: async (organizationId, createdBy) => {
        const [group] = await testApp.database
          .insert(deviceGroups)
          .values({ name: "Members group", organizationId, createdBy })
          .returning();
        return group.id;
      },
    };

    async function grant(
      resourceType: SharingResourceType,
      resourceId: string,
      granteeType: "user" | "team" | "organization",
      granteeId: string,
      role: "admin" | "viewer",
    ) {
      await testApp.addResourceGrant({ resourceType, resourceId, granteeType, granteeId, role });
    }

    it.each(["macro", "device_group"] as const)(
      "returns the %s's admin and viewer grant holders and the owning org's living owner, each once",
      async (resourceType) => {
        const org = await testApp.createOrganization();
        const orgOwner = await testApp.createTestUser({ name: "Org Owner" });
        await testApp.addOrganizationMember(org, orgOwner, "owner");
        const orgAdmin = await testApp.createTestUser({ name: "Org Admin" });
        await testApp.addOrganizationMember(org, orgAdmin, "admin");
        const deletedOwner = await testApp.createTestUser({
          name: "Deleted Owner",
          deletedAt: new Date(),
        });
        await testApp.addOrganizationMember(org, deletedOwner, "owner");

        const resourceId = await builders[resourceType](org, orgOwner);

        const grantAdmin = await testApp.createTestUser({ name: "Grant Admin" });
        await grant(resourceType, resourceId, "user", grantAdmin, "admin");
        const viewer = await testApp.createTestUser({ name: "Viewer" });
        await grant(resourceType, resourceId, "user", viewer, "viewer");
        await grant(resourceType, resourceId, "user", orgOwner, "viewer");

        const team = await testApp.createTeam(org);
        const teamMember = await testApp.createTestUser({ name: "Team Member" });
        await testApp.addTeamMember(team, teamMember);
        await grant(resourceType, resourceId, "team", team, "admin");

        const otherOrg = await testApp.createOrganization();
        const otherOrgMember = await testApp.createTestUser({ name: "Other Org Member" });
        await testApp.addOrganizationMember(otherOrg, otherOrgMember, "owner");
        await grant(resourceType, resourceId, "organization", otherOrg, "viewer");

        const deactivatedViewer = await testApp.createTestUser({
          name: "Deactivated Viewer",
          activated: false,
        });
        await grant(resourceType, resourceId, "user", deactivatedViewer, "viewer");

        const result = await repository.listMemberIds(resourceType, resourceId);

        assertSuccess(result);
        expect(result.value).toHaveLength(3);
        expect([...result.value].sort()).toEqual([grantAdmin, viewer, orgOwner].sort());
      },
    );

    it.each(["macro", "device_group"] as const)(
      "returns the creator of an ungranted %s in their personal workspace",
      async (resourceType) => {
        const creator = await testApp.createTestUser({ name: "Creator" });
        const workspace = await testApp.personalOrganizationId(creator);
        const resourceId = await builders[resourceType](workspace, creator);

        const result = await repository.listMemberIds(resourceType, resourceId);

        assertSuccess(result);
        expect(result.value).toEqual([creator]);
      },
    );

    it("reads the owners of the organization passed in, not the one the resource now names", async () => {
      const losingOrg = await testApp.createOrganization();
      const losingOwner = await testApp.createTestUser({ name: "Losing Owner" });
      await testApp.addOrganizationMember(losingOrg, losingOwner, "owner");
      const receivingOrg = await testApp.createOrganization();
      const receivingOwner = await testApp.createTestUser({ name: "Receiving Owner" });
      await testApp.addOrganizationMember(receivingOrg, receivingOwner, "owner");

      const macroId = await builders.macro(losingOrg, losingOwner);
      const viewer = await testApp.createTestUser({ name: "Viewer" });
      await grant("macro", macroId, "user", viewer, "viewer");
      await testApp.database
        .update(macros)
        .set({ organizationId: receivingOrg })
        .where(eq(macros.id, macroId));

      const passed = await repository.listMemberIds("macro", macroId, losingOrg);
      const none = await repository.listMemberIds("macro", macroId, null);

      assertSuccess(passed);
      expect([...passed.value].sort()).toEqual([losingOwner, viewer].sort());
      assertSuccess(none);
      expect(none.value).toEqual([viewer]);
    });
  });

  describe("isPhoneDevice", () => {
    it("tells a phone's own device from any other", async () => {
      const owner = await testApp.createTestUser({ name: "Owner" });
      const phone = await testApp.createIotDevice({ createdBy: owner, deviceType: "mobile" });
      const ambyte = await testApp.createIotDevice({ createdBy: owner, deviceType: "ambyte" });

      const isPhone = await repository.isPhoneDevice(phone.id);
      const isAmbytePhone = await repository.isPhoneDevice(ambyte.id);

      assertSuccess(isPhone);
      assertSuccess(isAmbytePhone);
      expect(isPhone.value).toBe(true);
      expect(isAmbytePhone.value).toBe(false);
    });
  });

  describe("transferToOrganization", () => {
    let owner: string;
    let lab: string;
    let partnerStation: string;

    beforeEach(async () => {
      owner = await testApp.createTestUser({ name: "Owner" });
      lab = await testApp.createOrganization();
      await testApp.addOrganizationMember(lab, owner, "owner");
      partnerStation = await testApp.createOrganization();
      await testApp.addOrganizationMember(partnerStation, owner, "owner");
    });

    const moveDevice = (deviceId: string, targetOrganizationId: string) =>
      repository.transferToOrganization({
        resourceType: "device",
        resourceId: deviceId,
        sourceOrganizationId: lab,
        targetOrganizationId,
        userId: owner,
        reauthorize: () => Promise.resolve(true),
      });

    async function deviceInLab() {
      const device = await testApp.createIotDevice({ createdBy: owner, organizationId: lab });
      const { experiment: labExperiment } = await testApp.createExperiment({
        name: "Lab trial",
        userId: owner,
        organizationId: lab,
      });
      const elsewhere = await testApp.createOrganization();
      const { experiment: otherExperiment } = await testApp.createExperiment({
        name: "Other trial",
        userId: owner,
        organizationId: elsewhere,
      });
      await testApp.database.insert(experimentDevices).values([
        { experimentId: labExperiment.id, deviceId: device.id, addedBy: owner },
        { experimentId: otherExperiment.id, deviceId: device.id, addedBy: owner },
      ]);
      const [labGroup, otherGroup] = await testApp.database
        .insert(deviceGroups)
        .values([
          { name: "Lab row", organizationId: lab, createdBy: owner },
          { name: "Other row", organizationId: elsewhere, createdBy: owner },
        ])
        .returning();
      await testApp.database.insert(deviceGroupMembers).values([
        { groupId: labGroup.id, deviceId: device.id, addedBy: owner },
        { groupId: otherGroup.id, deviceId: device.id, addedBy: owner },
      ]);
      const labMember = await testApp.createTestUser({ name: "Lab member" });
      await testApp.addOrganizationMember(lab, labMember, "member");
      await testApp.addResourceAdmin("device", device.id, labMember);
      const outsider = await testApp.createTestUser({ name: "Outsider" });
      await testApp.addResourceAdmin("device", device.id, outsider);
      return { device, labExperiment, otherExperiment, labGroup, otherGroup, labMember, outsider };
    }

    const stateOf = async (deviceId: string) => {
      const [row] = await testApp.database
        .select({ organizationId: iotDevices.organizationId })
        .from(iotDevices)
        .where(eq(iotDevices.id, deviceId));
      const bindings = await testApp.database
        .select({ id: experimentDevices.experimentId })
        .from(experimentDevices)
        .where(eq(experimentDevices.deviceId, deviceId));
      const groups = await testApp.database
        .select({ id: deviceGroupMembers.groupId })
        .from(deviceGroupMembers)
        .where(eq(deviceGroupMembers.deviceId, deviceId));
      const grantees = await testApp.database
        .select({ id: resourceGrants.granteeId })
        .from(resourceGrants)
        .where(
          and(eq(resourceGrants.resourceType, "device"), eq(resourceGrants.resourceId, deviceId)),
        );
      return {
        organizationId: row.organizationId,
        experimentIds: bindings.map((binding) => binding.id).sort(),
        groupIds: groups.map((group) => group.id).sort(),
        granteeIds: grantees.map((grantee) => grantee.id).sort(),
      };
    };

    it("returns the old organization's experiments, groups and member grants a device left", async () => {
      const { device, labExperiment, otherExperiment, labGroup, otherGroup, labMember, outsider } =
        await deviceInLab();

      const result = await moveDevice(device.id, partnerStation);

      assertSuccess(result);
      expect(result.value).toEqual({
        leftExperimentIds: [labExperiment.id],
        leftGroupIds: [labGroup.id],
        removedGranteeIds: [labMember],
      });
      expect(await stateOf(device.id)).toEqual({
        organizationId: partnerStation,
        experimentIds: [otherExperiment.id],
        groupIds: [otherGroup.id],
        granteeIds: [outsider],
      });
    });

    /** An experiment and a group in the person's own workspace, both holding the device. */
    const personalHoldsOf = async (userId: string, deviceId: string) => {
      const organizationId = await testApp.personalOrganizationId(userId);
      const { experiment } = await testApp.createExperiment({
        name: `Trial of ${userId}`,
        userId,
        organizationId,
      });
      await testApp.database
        .insert(experimentDevices)
        .values({ experimentId: experiment.id, deviceId, addedBy: userId });
      const [group] = await testApp.database
        .insert(deviceGroups)
        .values({ name: "My bench", organizationId, createdBy: userId })
        .returning();
      await testApp.database
        .insert(deviceGroupMembers)
        .values({ groupId: group.id, deviceId, addedBy: userId });
      return { experimentId: experiment.id, groupId: group.id };
    };

    const canRead = async (userId: string, deviceId: string) => {
      const decision = await testApp.module
        .get(AuthorizationService)
        .can(userId, { resourceType: "device", resourceId: deviceId, action: "read" });
      return decision.allow;
    };

    // A personal workspace is its owner's alone, so what it holds goes as the owner's grant does.
    it("leaves the personal experiments and groups of the old organization's members, and no one else's", async () => {
      const { device, labExperiment, otherExperiment, labGroup, otherGroup, labMember, outsider } =
        await deviceInLab();
      const member = await personalHoldsOf(labMember, device.id);
      const other = await personalHoldsOf(outsider, device.id);

      const result = await moveDevice(device.id, partnerStation);

      assertSuccess(result);
      expect([...result.value.leftExperimentIds].sort()).toEqual(
        [labExperiment.id, member.experimentId].sort(),
      );
      expect([...result.value.leftGroupIds].sort()).toEqual([labGroup.id, member.groupId].sort());
      const state = await stateOf(device.id);
      expect(state.experimentIds).toEqual([otherExperiment.id, other.experimentId].sort());
      expect(state.groupIds).toEqual([otherGroup.id, other.groupId].sort());
      expect(await canRead(labMember, device.id)).toBe(false);
    });

    it("leaves the personal experiment and group of a member of both organizations, who keeps their role's access", async () => {
      const { device, labExperiment, labGroup } = await deviceInLab();
      const both = await testApp.createTestUser({ name: "Member of both" });
      await testApp.addOrganizationMember(lab, both, "member");
      await testApp.addOrganizationMember(partnerStation, both, "member");
      const held = await personalHoldsOf(both, device.id);

      const result = await moveDevice(device.id, partnerStation);

      assertSuccess(result);
      expect([...result.value.leftExperimentIds].sort()).toEqual(
        [labExperiment.id, held.experimentId].sort(),
      );
      expect([...result.value.leftGroupIds].sort()).toEqual([labGroup.id, held.groupId].sort());
      expect(await canRead(both, device.id)).toBe(true);
    });

    it("keeps the experiments and groups of the personal workspace a device moves into", async () => {
      const { device, labExperiment, labGroup } = await deviceInLab();
      const held = await personalHoldsOf(owner, device.id);

      const result = await moveDevice(device.id, await testApp.personalOrganizationId(owner));

      assertSuccess(result);
      expect(result.value.leftExperimentIds).toEqual([labExperiment.id]);
      expect(result.value.leftGroupIds).toEqual([labGroup.id]);
      const state = await stateOf(device.id);
      expect(state.experimentIds).toContain(held.experimentId);
      expect(state.groupIds).toContain(held.groupId);
    });

    it("rolls the removals back with the move when a later step in the transaction fails", async () => {
      const { device } = await deviceInLab();
      const before = await stateOf(device.id);
      // A plain member of the destination is seeded a grant, which a closed account is
      // refused: the last step, after the removals.
      const destination = await testApp.createOrganization();
      const destinationOwner = await testApp.createTestUser({ name: "Destination owner" });
      await testApp.addOrganizationMember(destination, destinationOwner, "owner");
      await testApp.addOrganizationMember(destination, owner, "member");
      await testApp.database
        .update(profiles)
        .set({ deletedAt: new Date() })
        .where(eq(profiles.userId, owner));

      const result = await moveDevice(device.id, destination);

      assertFailure(result);
      expect(result.error.message).toBe(
        "Cannot create resources with a closed account. Please sign in again.",
      );
      expect(await stateOf(device.id)).toEqual(before);
    });

    it("seeds the mover's grant after the old organization's member grants go", async () => {
      const { device, labMember, outsider } = await deviceInLab();
      // A plain member of a destination with a living owner is seeded an admin grant.
      // The mover also belongs to the old organization, so a grant seeded before the
      // sweep would be swept with the other members' grants.
      const destination = await testApp.createOrganization();
      const destinationOwner = await testApp.createTestUser({ name: "Destination owner" });
      await testApp.addOrganizationMember(destination, destinationOwner, "owner");
      await testApp.addOrganizationMember(destination, owner, "member");

      const result = await moveDevice(device.id, destination);

      assertSuccess(result);
      const decision = await testApp.module
        .get(AuthorizationService)
        .can(owner, { resourceType: "device", resourceId: device.id, action: "manage" });
      expect(decision).toMatchObject({ allow: true, reason: "resource-grant:user" });
      expect(result.value.removedGranteeIds).toEqual([labMember]);
      expect((await stateOf(device.id)).granteeIds).toEqual([outsider, owner].sort());
    });

    it("leaves a device with no owning organization bound and grouped everywhere", async () => {
      const { device, labExperiment, otherExperiment, labGroup, otherGroup, labMember, outsider } =
        await deviceInLab();
      await testApp.database
        .update(iotDevices)
        .set({ organizationId: null })
        .where(eq(iotDevices.id, device.id));

      const result = await repository.transferToOrganization({
        resourceType: "device",
        resourceId: device.id,
        sourceOrganizationId: null,
        targetOrganizationId: partnerStation,
        userId: owner,
        reauthorize: () => Promise.resolve(true),
      });

      assertSuccess(result);
      expect(result.value).toEqual({
        leftExperimentIds: [],
        leftGroupIds: [],
        removedGranteeIds: [],
      });
      expect(await stateOf(device.id)).toEqual({
        organizationId: partnerStation,
        experimentIds: [labExperiment.id, otherExperiment.id].sort(),
        groupIds: [labGroup.id, otherGroup.id].sort(),
        granteeIds: [labMember, outsider].sort(),
      });
    });

    it("takes nothing but the row and its team grants from any other resource", async () => {
      const macro = await testApp.createMacro({ name: "M", createdBy: owner, organizationId: lab });
      const labMember = await testApp.createTestUser({ name: "Lab member" });
      await testApp.addOrganizationMember(lab, labMember, "member");
      await testApp.addResourceAdmin("macro", macro.id, labMember);

      const result = await repository.transferToOrganization({
        resourceType: "macro",
        resourceId: macro.id,
        sourceOrganizationId: lab,
        targetOrganizationId: partnerStation,
        userId: owner,
        reauthorize: () => Promise.resolve(true),
      });

      assertSuccess(result);
      expect(result.value).toEqual({
        leftExperimentIds: [],
        leftGroupIds: [],
        removedGranteeIds: [],
      });
      const grants = await testApp.database
        .select({ granteeId: resourceGrants.granteeId })
        .from(resourceGrants)
        .where(
          and(eq(resourceGrants.resourceType, "macro"), eq(resourceGrants.resourceId, macro.id)),
        );
      expect(grants).toEqual([{ granteeId: labMember }]);
    });
  });

  describe("findOrganization", () => {
    it("returns an existing organization's name and slug", async () => {
      const org = await testApp.createOrganization("Field Station North", {
        slug: "field-station-north",
      });

      const result = await repository.findOrganization(org);

      assertSuccess(result);
      expect(result.value).toEqual({ name: "Field Station North", slug: "field-station-north" });
    });

    it("returns null for an unknown id", async () => {
      const result = await repository.findOrganization(crypto.randomUUID());

      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });
});
