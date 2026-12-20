import { StatusCodes } from "http-status-codes";

import type { TransferableResourceType } from "@repo/api/domains/sharing/transfer-org/sharing-transfer-org.schema";
import {
  and,
  calibrationRuns,
  deviceCalibrations,
  deviceGroupMembers,
  deviceGroups,
  eq,
  experimentDevices,
  iotDevices,
  macros,
  notifications,
  organizations,
  profiles,
  resourceGrants,
  sql,
} from "@repo/database";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AppError, assertFailure, assertSuccess, failure } from "../../../../common/utils/fp-utils";
import { NotificationRepository } from "../../../../notifications/core/repositories/notification.repository";
import {
  audienceDeliveries,
  audienceNotifications,
  grantResourceAudience,
  heardByAllButTheActor,
  notificationsFor,
  seedResourceAudience,
} from "../../../../test/resource-audience";
import type { ResourceAudience } from "../../../../test/resource-audience";
import { TestHarness } from "../../../../test/test-harness";
import { SharingRepository } from "../../../core/repositories/sharing.repository";
import { TransferResourceOrgUseCase } from "./transfer-resource-org";

/**
 * Moving a resource between organizations. The gate is the whole point: full
 * control of the resource is not enough, because grant tiers carry `manage` and
 * revoking a grant is `share`-gated — so a "Can edit" collaborator allowed to
 * transfer could walk off with somebody else's work and lock them out of it.
 * Authority over the organization losing the resource is what has to be proven,
 * and the one case with nobody to take it from is the one that relaxes it.
 */
describe("TransferResourceOrgUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: TransferResourceOrgUseCase;
  let authz: AuthorizationService;
  let owner: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    useCase = testApp.module.get(TransferResourceOrgUseCase);
    authz = testApp.module.get(AuthorizationService);
    owner = await testApp.createTestUser({ name: "Owner" });
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  /** An organization plus a macro it owns. */
  async function labWithMacro(ownerRole: "owner" | "admin" = "owner") {
    const organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, owner, ownerRole);
    const macro = await testApp.createMacro({ name: "M", createdBy: owner, organizationId });
    return { organizationId, macro };
  }

  const owningOrgOf = async (macroId: string) => {
    const [row] = await testApp.database
      .select({ organizationId: macros.organizationId })
      .from(macros)
      .where(eq(macros.id, macroId));
    return row.organizationId;
  };

  const grantsOn = (macroId: string, granteeType: "user" | "organization" | "team") =>
    testApp.database
      .select({ granteeId: resourceGrants.granteeId, role: resourceGrants.role })
      .from(resourceGrants)
      .where(
        and(
          eq(resourceGrants.resourceType, "macro"),
          eq(resourceGrants.resourceId, macroId),
          eq(resourceGrants.granteeType, granteeType),
        ),
      );

  /** Close the only account that owns an organization, leaving it a husk. */
  const closeAccount = (userId: string) =>
    testApp.database
      .update(profiles)
      .set({ deletedAt: new Date() })
      .where(eq(profiles.userId, userId));

  it("moves a macro from an organization the caller owns into their workspace", async () => {
    const { organizationId, macro } = await labWithMacro();
    const personal = await testApp.personalOrganizationId(owner);

    const result = await useCase.execute(owner, "macro", macro.id, personal);

    assertSuccess(result);
    expect(result.value).toEqual({
      resourceType: "macro",
      resourceId: macro.id,
      organizationId: personal,
    });
    expect(await owningOrgOf(macro.id)).toBe(personal);
    // The organization it left keeps nothing: the whole point of the move is that
    // the delete block on the old organization is now clear.
    expect(await owningOrgOf(macro.id)).not.toBe(organizationId);
  });

  it("lets an admin of the owning organization transfer too", async () => {
    const { organizationId, macro } = await labWithMacro("admin");
    // Somebody has to own it, or this would be the husk case instead.
    const livingOwner = await testApp.createTestUser({ name: "Boss" });
    await testApp.addOrganizationMember(organizationId, livingOwner, "owner");
    const personal = await testApp.personalOrganizationId(owner);

    assertSuccess(await useCase.execute(owner, "macro", macro.id, personal));
    expect(await owningOrgOf(macro.id)).toBe(personal);
  });

  it("refuses a Can-edit grantee while the owning organization has a living owner", async () => {
    const { organizationId, macro } = await labWithMacro();
    const collaborator = await testApp.createTestUser({ name: "Collaborator" });
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "user",
      granteeId: collaborator,
      role: "admin",
    });
    const personal = await testApp.personalOrganizationId(collaborator);

    // They can manage the macro — publish it, even delete it — but taking it out
    // of the organization is not theirs to do.
    expect(
      (
        await authz.can(collaborator, {
          resourceType: "macro",
          resourceId: macro.id,
          action: "manage",
        })
      ).allow,
    ).toBe(true);

    const result = await useCase.execute(collaborator, "macro", macro.id, personal);

    assertFailure(result);
    expect(result.error.statusCode).toBe(StatusCodes.FORBIDDEN);
    expect(await owningOrgOf(macro.id)).toBe(organizationId);
  });

  it("lets that same grantee rescue the macro once the organization has no living owner", async () => {
    const { macro } = await labWithMacro();
    const collaborator = await testApp.createTestUser({ name: "Collaborator" });
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "user",
      granteeId: collaborator,
      role: "admin",
    });
    const personal = await testApp.personalOrganizationId(collaborator);
    // Nobody is left to move it, and the organization can never be deleted while
    // it still owns something — this is the only way out.
    await closeAccount(owner);

    assertSuccess(await useCase.execute(collaborator, "macro", macro.id, personal));
    expect(await owningOrgOf(macro.id)).toBe(personal);
  });

  it("refuses the grantee while the organization still has a living admin", async () => {
    const { organizationId, macro } = await labWithMacro();
    // Losing the owner does not make an organization abandoned. Carol still runs
    // it, and the resource is hers to keep.
    const admin = await testApp.createTestUser({ name: "Carol" });
    await testApp.addOrganizationMember(organizationId, admin, "admin");
    const collaborator = await testApp.createTestUser({ name: "Bob" });
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "user",
      granteeId: collaborator,
      role: "admin",
    });
    const personal = await testApp.personalOrganizationId(collaborator);
    await closeAccount(owner);

    const result = await useCase.execute(collaborator, "macro", macro.id, personal);

    assertFailure(result);
    expect(result.error.statusCode).toBe(StatusCodes.FORBIDDEN);
    expect(await owningOrgOf(macro.id)).toBe(organizationId);
    // The capability rides the same predicate, so the UI must not offer it either.
    expect(await authz.canTransferOut(collaborator, organizationId)).toBe(false);
  });

  it("opens the rescue only once every owner and admin is gone", async () => {
    const { organizationId, macro } = await labWithMacro();
    const admin = await testApp.createTestUser({ name: "Carol" });
    await testApp.addOrganizationMember(organizationId, admin, "admin");
    const collaborator = await testApp.createTestUser({ name: "Bob" });
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "user",
      granteeId: collaborator,
      role: "admin",
    });
    const personal = await testApp.personalOrganizationId(collaborator);
    await closeAccount(owner);
    await closeAccount(admin);

    // Nobody inside can act any more, so the resource really is stranded.
    expect(await authz.canTransferOut(collaborator, organizationId)).toBe(true);
    assertSuccess(await useCase.execute(collaborator, "macro", macro.id, personal));
    expect(await owningOrgOf(macro.id)).toBe(personal);
  });

  it("refuses a grant revoked after the gate but before the transaction's locks", async () => {
    const { organizationId, macro } = await labWithMacro();
    const collaborator = await testApp.createTestUser({ name: "Bob" });
    const grant = await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "user",
      granteeId: collaborator,
      role: "admin",
    });
    const personal = await testApp.personalOrganizationId(collaborator);
    await closeAccount(owner);

    // The window the pre-flight gate cannot cover: the transaction can wait on its
    // locks for a long time, and on this path the organization test passes for
    // everybody, so only re-reading the caller's own access catches the revoke.
    const repo = testApp.module.get(SharingRepository);
    // Bound before the spy replaces the method, so the mock can still reach the
    // real implementation without recursing back through itself.
    const original = repo.transferToOrganization.bind(
      repo,
    ) as SharingRepository["transferToOrganization"];
    vi.spyOn(repo, "transferToOrganization").mockImplementationOnce(async (params) => {
      await testApp.removeResourceGrant(grant.id);
      return original(params);
    });

    const result = await useCase.execute(collaborator, "macro", macro.id, personal);

    assertFailure(result);
    expect(result.error.statusCode).toBe(StatusCodes.FORBIDDEN);
    expect(await owningOrgOf(macro.id)).toBe(organizationId);
  });

  it("refuses a transfer to an organization the caller does not belong to", async () => {
    const { organizationId, macro } = await labWithMacro();
    const elsewhere = await testApp.createOrganization();

    const result = await useCase.execute(owner, "macro", macro.id, elsewhere);

    assertFailure(result);
    expect(result.error.statusCode).toBe(StatusCodes.FORBIDDEN);
    expect(await owningOrgOf(macro.id)).toBe(organizationId);
  });

  it("refuses a transfer to the organization that already owns it", async () => {
    const { organizationId, macro } = await labWithMacro();

    const result = await useCase.execute(owner, "macro", macro.id, organizationId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
  });

  it("refuses somebody who cannot manage the resource at all", async () => {
    const { macro } = await labWithMacro();
    const stranger = await testApp.createTestUser({ name: "Stranger" });
    const personal = await testApp.personalOrganizationId(stranger);

    // A public macro anyone can read, and nothing more — the same 403 the rest of
    // the sharing surface gives; a resource that does not exist answers 404.
    const result = await useCase.execute(stranger, "macro", macro.id, personal);

    assertFailure(result);
    expect(result.error.statusCode).toBe(StatusCodes.FORBIDDEN);

    const missing = await useCase.execute(stranger, "macro", crypto.randomUUID(), personal);
    assertFailure(missing);
    expect(missing.error.statusCode).toBe(StatusCodes.NOT_FOUND);
  });

  it("drops the source organization's team grants and keeps every other grant", async () => {
    const { organizationId, macro } = await labWithMacro();
    const teamId = await testApp.createTeam(organizationId);
    const teammate = await testApp.createTestUser({ name: "Teammate" });
    await testApp.addTeamMember(teamId, teammate);
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "team",
      granteeId: teamId,
      role: "admin",
    });
    const collaborator = await testApp.createTestUser({ name: "Collaborator" });
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "user",
      granteeId: collaborator,
      role: "viewer",
    });
    const partnerOrg = await testApp.createOrganization();
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "organization",
      granteeId: partnerOrg,
      role: "viewer",
    });
    const personal = await testApp.personalOrganizationId(owner);

    expect(
      (await authz.can(teammate, { resourceType: "macro", resourceId: macro.id, action: "update" }))
        .allow,
    ).toBe(true);

    assertSuccess(await useCase.execute(owner, "macro", macro.id, personal));

    // A team cannot exist outside its organization, so a team grant cannot follow
    // the resource out — the access it conferred goes with it.
    expect(await grantsOn(macro.id, "team")).toEqual([]);
    expect(
      (await authz.can(teammate, { resourceType: "macro", resourceId: macro.id, action: "update" }))
        .allow,
    ).toBe(false);
    // Everything else survives untouched.
    expect(await grantsOn(macro.id, "user")).toEqual([{ granteeId: collaborator, role: "viewer" }]);
    expect(await grantsOn(macro.id, "organization")).toEqual([
      { granteeId: partnerOrg, role: "viewer" },
    ]);
  });

  it("drops the receiving organization's own grant and keeps every other grant", async () => {
    const { organizationId, macro } = await labWithMacro();
    const target = await testApp.createOrganization();
    const targetOwner = await testApp.createTestUser({ name: "Target owner" });
    await testApp.addOrganizationMember(target, targetOwner, "owner");
    await testApp.addOrganizationMember(target, owner, "member");
    const plainMember = await testApp.createTestUser({ name: "Plain member" });
    await testApp.addOrganizationMember(target, plainMember, "member");
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "organization",
      granteeId: target,
      role: "admin",
    });
    const partnerOrg = await testApp.createOrganization();
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "organization",
      granteeId: partnerOrg,
      role: "viewer",
    });
    const collaborator = await testApp.createTestUser({ name: "Collaborator" });
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "user",
      granteeId: collaborator,
      role: "viewer",
    });
    const teamId = await testApp.createTeam(organizationId);
    await testApp.addResourceGrant({
      resourceType: "macro",
      resourceId: macro.id,
      granteeType: "team",
      granteeId: teamId,
      role: "admin",
    });

    expect(
      (
        await authz.can(plainMember, {
          resourceType: "macro",
          resourceId: macro.id,
          action: "update",
        })
      ).allow,
    ).toBe(true);

    assertSuccess(await useCase.execute(owner, "macro", macro.id, target));

    // An organization holding a share on its own resource would make every plain
    // member an editor through the grant rather than a reader through membership.
    expect(await grantsOn(macro.id, "organization")).toEqual([
      { granteeId: partnerOrg, role: "viewer" },
    ]);
    expect(
      (
        await authz.can(plainMember, {
          resourceType: "macro",
          resourceId: macro.id,
          action: "update",
        })
      ).allow,
    ).toBe(false);
    expect(await grantsOn(macro.id, "team")).toEqual([]);
    const userGrants = await grantsOn(macro.id, "user");
    expect(userGrants).toHaveLength(2);
    expect(userGrants).toEqual(
      expect.arrayContaining([
        { granteeId: collaborator, role: "viewer" },
        { granteeId: owner, role: "admin" },
      ]),
    );
  });

  it("moves the resource's updated_at forward", async () => {
    const { macro } = await labWithMacro();
    const personal = await testApp.personalOrganizationId(owner);
    // Staged well into the past rather than compared against the create: both writes
    // can land in the same millisecond, and the assertion has to bite on a stale row.
    const stale = new Date("2020-01-01T00:00:00.000Z");
    await testApp.database.execute(
      sql`UPDATE ${macros} SET ${sql.identifier("updated_at")} = ${stale.toISOString()}::timestamp WHERE ${macros.id} = ${macro.id}`,
    );

    assertSuccess(await useCase.execute(owner, "macro", macro.id, personal));

    // The move goes through raw SQL because the table is a union, so drizzle's
    // `$onUpdate` never fires — and the showcase orders by this column.
    const [after] = await testApp.database
      .select({ updatedAt: macros.updatedAt })
      .from(macros)
      .where(eq(macros.id, macro.id));
    expect(after.updatedAt.getTime()).toBeGreaterThan(stale.getTime());
  });

  it("leaves visibility and the embargo alone", async () => {
    const organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, owner, "owner");
    const embargoUntil = new Date("2030-01-01T00:00:00.000Z");
    const { experiment } = await testApp.createExperiment({
      name: "E",
      userId: owner,
      organizationId,
      visibility: "public",
      embargoUntil,
    });
    const personal = await testApp.personalOrganizationId(owner);

    assertSuccess(await useCase.execute(owner, "experiment", experiment.id, personal));

    const ownership = await authz.getOwnership("experiment", experiment.id);
    expect(ownership).toMatchObject({ organizationId: personal, visibility: "public" });
  });

  it("seeds the mover an admin grant when they are only a plain member of the target", async () => {
    const { macro } = await labWithMacro();
    const target = await testApp.createOrganization();
    // The target has to have a living owner of its own, or this would prove the
    // husk branch instead — `orgHasLivingOwner` short-circuits and the read-only
    // membership below is never consulted.
    const targetOwner = await testApp.createTestUser({ name: "Target owner" });
    await testApp.addOrganizationMember(target, targetOwner, "owner");
    // Read-only there: without a seeded grant the mover would come out the other
    // side unable to touch what they just moved.
    await testApp.addOrganizationMember(target, owner, "member");

    assertSuccess(await useCase.execute(owner, "macro", macro.id, target));

    expect(await grantsOn(macro.id, "user")).toEqual([{ granteeId: owner, role: "admin" }]);
    expect(
      (await authz.can(owner, { resourceType: "macro", resourceId: macro.id, action: "manage" }))
        .allow,
    ).toBe(true);
  });

  it("seeds the mover an admin grant when the target organization has no living owner", async () => {
    const { macro } = await labWithMacro();
    // The other branch of the same guard: nobody in the target is answerable, so
    // the resource would land there with nobody able to act on it.
    const target = await testApp.createOrganization();
    const deadOwner = await testApp.createTestUser({ name: "Dead owner" });
    await testApp.addOrganizationMember(target, deadOwner, "owner");
    await testApp.addOrganizationMember(target, owner, "member");
    await closeAccount(deadOwner);

    assertSuccess(await useCase.execute(owner, "macro", macro.id, target));

    expect(await grantsOn(macro.id, "user")).toEqual([{ granteeId: owner, role: "admin" }]);
  });

  it("seeds nothing when the mover already owns the target organization", async () => {
    const { macro } = await labWithMacro();
    const personal = await testApp.personalOrganizationId(owner);

    assertSuccess(await useCase.execute(owner, "macro", macro.id, personal));

    // Owners are not collaborators on their own resources — the Owner row on the
    // sharing surface is synthesized from the organization, not from a grant.
    expect(await grantsOn(macro.id, "user")).toEqual([]);
  });

  describe("moving a device", () => {
    let lab: string;
    let partnerStation: string;

    beforeEach(async () => {
      lab = await testApp.createOrganization("Plant Sensing Lab");
      await testApp.addOrganizationMember(lab, owner, "owner");
      partnerStation = await testApp.createOrganization("Partner Field Station");
      const partnerOwner = await testApp.createTestUser({ name: "Partner owner" });
      await testApp.addOrganizationMember(partnerStation, partnerOwner, "owner");
      await testApp.addOrganizationMember(partnerStation, owner, "admin");
    });

    const createDevice = (deviceType: "ambyte" | "mobile" = "ambyte") =>
      testApp.createIotDevice({
        createdBy: owner,
        organizationId: lab,
        deviceType,
        certificateId: "certificate-1",
        certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/certificate-1",
      });

    const bind = (experimentId: string, deviceId: string) =>
      testApp.database
        .insert(experimentDevices)
        .values({ experimentId, deviceId, addedBy: owner });

    async function groupWith(deviceId: string, organizationId: string) {
      const [group] = await testApp.database
        .insert(deviceGroups)
        .values({ name: "Greenhouse row", organizationId, createdBy: owner })
        .returning();
      await testApp.database
        .insert(deviceGroupMembers)
        .values({ groupId: group.id, deviceId, addedBy: owner });
      return group.id;
    }

    const boundExperiments = async (deviceId: string) =>
      (
        await testApp.database
          .select({ experimentId: experimentDevices.experimentId })
          .from(experimentDevices)
          .where(eq(experimentDevices.deviceId, deviceId))
      ).map((row) => row.experimentId);

    const groupsOf = async (deviceId: string) =>
      (
        await testApp.database
          .select({ groupId: deviceGroupMembers.groupId })
          .from(deviceGroupMembers)
          .where(eq(deviceGroupMembers.deviceId, deviceId))
      ).map((row) => row.groupId);

    const deviceGrantees = async (deviceId: string) =>
      (
        await testApp.database
          .select({ granteeId: resourceGrants.granteeId })
          .from(resourceGrants)
          .where(
            and(eq(resourceGrants.resourceType, "device"), eq(resourceGrants.resourceId, deviceId)),
          )
      ).map((row) => row.granteeId);

    const deviceRow = async (deviceId: string) => {
      const [row] = await testApp.database
        .select()
        .from(iotDevices)
        .where(eq(iotDevices.id, deviceId));
      return row;
    };

    const canRead = async (userId: string, deviceId: string) =>
      (await authz.can(userId, { resourceType: "device", resourceId: deviceId, action: "read" }))
        .allow;

    it("moves a device into an organization the mover administers", async () => {
      const device = await createDevice();

      const result = await useCase.execute(owner, "device", device.id, partnerStation);

      assertSuccess(result);
      expect(result.value).toEqual({
        resourceType: "device",
        resourceId: device.id,
        organizationId: partnerStation,
      });
      expect((await deviceRow(device.id)).organizationId).toBe(partnerStation);
    });

    it("moves a device into the mover's personal workspace", async () => {
      const device = await createDevice();
      const personal = await testApp.personalOrganizationId(owner);

      assertSuccess(await useCase.execute(owner, "device", device.id, personal));

      expect((await deviceRow(device.id)).organizationId).toBe(personal);
    });

    it("leaves the old organization's experiments and keeps another organization's", async () => {
      const device = await createDevice();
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
      await bind(labExperiment.id, device.id);
      await bind(otherExperiment.id, device.id);

      assertSuccess(await useCase.execute(owner, "device", device.id, partnerStation));

      expect(await boundExperiments(device.id)).toEqual([otherExperiment.id]);
    });

    it("leaves the old organization's groups and keeps another organization's", async () => {
      const device = await createDevice();
      await groupWith(device.id, lab);
      const elsewhere = await testApp.createOrganization();
      const otherGroup = await groupWith(device.id, elsewhere);

      assertSuccess(await useCase.execute(owner, "device", device.id, partnerStation));

      expect(await groupsOf(device.id)).toEqual([otherGroup]);
    });

    it("drops the grants of the old organization's members and keeps an outsider's", async () => {
      const device = await createDevice();
      const labMember = await testApp.createTestUser({ name: "Lab member" });
      await testApp.addOrganizationMember(lab, labMember, "member");
      await testApp.addResourceAdmin("device", device.id, labMember);
      const memberOfBoth = await testApp.createTestUser({ name: "Member of both" });
      await testApp.addOrganizationMember(lab, memberOfBoth, "member");
      await testApp.addOrganizationMember(partnerStation, memberOfBoth, "member");
      await testApp.addResourceAdmin("device", device.id, memberOfBoth);
      const outsider = await testApp.createTestUser({ name: "Outsider" });
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: device.id,
        granteeType: "user",
        granteeId: outsider,
        role: "viewer",
      });

      assertSuccess(await useCase.execute(owner, "device", device.id, partnerStation));

      expect(await deviceGrantees(device.id)).toEqual([outsider]);
      expect(await canRead(labMember, device.id)).toBe(false);
      expect(await canRead(outsider, device.id)).toBe(true);
      // Their role in the destination still reads, and nothing more.
      expect(await canRead(memberOfBoth, device.id)).toBe(true);
      expect(
        (
          await authz.can(memberOfBoth, {
            resourceType: "device",
            resourceId: device.id,
            action: "manage",
          })
        ).allow,
      ).toBe(false);
    });

    it("keeps read access through another organization's experiment the device stays bound to", async () => {
      const device = await createDevice();
      const elsewhere = await testApp.createOrganization();
      const { experiment: otherExperiment } = await testApp.createExperiment({
        name: "Other trial",
        userId: owner,
        organizationId: elsewhere,
      });
      const { experiment: labExperiment } = await testApp.createExperiment({
        name: "Lab trial",
        userId: owner,
        organizationId: lab,
      });
      await bind(otherExperiment.id, device.id);
      await bind(labExperiment.id, device.id);
      const otherCollaborator = await testApp.createTestUser({ name: "Other collaborator" });
      await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: otherExperiment.id,
        granteeType: "user",
        granteeId: otherCollaborator,
        role: "viewer",
      });
      const labCollaborator = await testApp.createTestUser({ name: "Lab collaborator" });
      await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: labExperiment.id,
        granteeType: "user",
        granteeId: labCollaborator,
        role: "viewer",
      });
      expect(await canRead(labCollaborator, device.id)).toBe(true);

      assertSuccess(await useCase.execute(owner, "device", device.id, partnerStation));

      expect(await canRead(otherCollaborator, device.id)).toBe(true);
      expect(await canRead(labCollaborator, device.id)).toBe(false);
    });

    it("keeps its bench sessions, the calibration in force and its certificate", async () => {
      const device = await createDevice();
      const operator = await testApp.createTestUser({ name: "Bench operator" });
      await testApp.addOrganizationMember(lab, operator, "member");
      const definition = await testApp.createCalibrationDefinition({
        name: "PAR gain",
        createdBy: owner,
        organizationId: lab,
      });
      const [run] = await testApp.database
        .insert(calibrationRuns)
        .values({
          definitionId: definition.id,
          deviceId: device.id,
          requestedBy: operator,
          inputSource: "bench_wizard",
          status: "approved",
          reviewedBy: owner,
          reviewedAt: new Date(),
        })
        .returning();
      const [inForce] = await testApp.database
        .insert(deviceCalibrations)
        .values({ deviceId: device.id, runId: run.id, blocks: {}, approvedBy: owner })
        .returning();

      assertSuccess(await useCase.execute(owner, "device", device.id, partnerStation));

      const [runAfter] = await testApp.database
        .select({ requestedBy: calibrationRuns.requestedBy, reviewedBy: calibrationRuns.reviewedBy })
        .from(calibrationRuns)
        .where(eq(calibrationRuns.id, run.id));
      expect(runAfter).toEqual({ requestedBy: operator, reviewedBy: owner });
      const inForceAfter = await testApp.database
        .select({ id: deviceCalibrations.id, approvedBy: deviceCalibrations.approvedBy })
        .from(deviceCalibrations)
        .where(eq(deviceCalibrations.deviceId, device.id));
      expect(inForceAfter).toEqual([{ id: inForce.id, approvedBy: owner }]);
      expect(await deviceRow(device.id)).toMatchObject({
        certificateId: "certificate-1",
        certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/certificate-1",
        thingName: device.thingName,
      });
    });

    it("refuses a phone's own device", async () => {
      const phone = await createDevice("mobile");

      const result = await useCase.execute(owner, "device", phone.id, partnerStation);

      assertFailure(result);
      expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(result.error.code).toBe("TRANSFER_PHONE_DEVICE");
      expect(result.error.details).toEqual({ resourceType: "device", resourceId: phone.id });
      expect((await deviceRow(phone.id)).organizationId).toBe(lab);
    });

    it("refuses a destination the mover does not belong to, and keeps everything", async () => {
      const device = await createDevice();
      const { experiment } = await testApp.createExperiment({
        name: "Lab trial",
        userId: owner,
        organizationId: lab,
      });
      await bind(experiment.id, device.id);
      const elsewhere = await testApp.createOrganization();

      const result = await useCase.execute(owner, "device", device.id, elsewhere);

      assertFailure(result);
      expect(result.error.code).toBe("TRANSFER_NOT_TARGET_MEMBER");
      expect(result.error.details).toEqual({
        resourceType: "device",
        resourceId: device.id,
        organizationId: elsewhere,
      });
      expect(await boundExperiments(device.id)).toEqual([experiment.id]);
    });

    it("refuses a Can-edit grantee of a device whose organization still has an owner", async () => {
      const device = await createDevice();
      const editor = await testApp.createTestUser({ name: "Editor" });
      await testApp.addResourceAdmin("device", device.id, editor);
      const personal = await testApp.personalOrganizationId(editor);

      const result = await useCase.execute(editor, "device", device.id, personal);

      assertFailure(result);
      expect(result.error.code).toBe("TRANSFER_NOT_SOURCE_ADMIN");
      expect((await deviceRow(device.id)).organizationId).toBe(lab);
    });

    it("rolls back the move, the removals and the grants together when a later step fails", async () => {
      const device = await createDevice();
      const { experiment } = await testApp.createExperiment({
        name: "Lab trial",
        userId: owner,
        organizationId: lab,
      });
      await bind(experiment.id, device.id);
      const group = await groupWith(device.id, lab);
      const labMember = await testApp.createTestUser({ name: "Lab member" });
      await testApp.addOrganizationMember(lab, labMember, "member");
      await testApp.addResourceAdmin("device", device.id, labMember);
      // A plain member of the destination needs a seeded grant, and a closed account
      // is refused one: that refusal comes after the removals, inside the same
      // transaction.
      const destination = await testApp.createOrganization();
      const destinationOwner = await testApp.createTestUser({ name: "Destination owner" });
      await testApp.addOrganizationMember(destination, destinationOwner, "owner");
      await testApp.addOrganizationMember(destination, owner, "member");
      await closeAccount(owner);

      const result = await useCase.execute(owner, "device", device.id, destination);

      assertFailure(result);
      expect(result.error.message).toBe(
        "Cannot create resources with a closed account. Please sign in again.",
      );
      expect((await deviceRow(device.id)).organizationId).toBe(lab);
      expect(await boundExperiments(device.id)).toEqual([experiment.id]);
      expect(await groupsOf(device.id)).toEqual([group]);
      expect(await deviceGrantees(device.id)).toEqual([labMember]);
    });
  });

  describe("notifying everyone the move takes something from", () => {
    const builders: Record<
      TransferableResourceType,
      (name: string, createdBy: string, organizationId: string) => Promise<string>
    > = {
      experiment: async (name, userId, organizationId) =>
        (await testApp.createExperiment({ name, userId, organizationId })).experiment.id,
      macro: async (name, createdBy, organizationId) =>
        (await testApp.createMacro({ name, createdBy, organizationId })).id,
      protocol: async (name, createdBy, organizationId) =>
        (await testApp.createProtocol({ name, createdBy, organizationId })).id,
      workbook: async (name, createdBy, organizationId) =>
        (await testApp.createWorkbook({ name, createdBy, organizationId })).id,
      calibration_definition: async (name, createdBy, organizationId) =>
        (await testApp.createCalibrationDefinition({ name, createdBy, organizationId })).id,
      device: async (name, createdBy, organizationId) =>
        (await testApp.createIotDevice({ name, createdBy, organizationId })).id,
    };

    let audience: ResourceAudience;
    let receivingOrg: string;
    let receivingOwner: string;

    beforeEach(async () => {
      audience = await seedResourceAudience(testApp);
      // The mover administers the losing organization and belongs to the receiving one.
      await testApp.addOrganizationMember(audience.organizationId, audience.actor, "admin");
      receivingOrg = await testApp.createOrganization("Receiving Lab");
      receivingOwner = await testApp.createTestUser({ name: "Receiving Owner" });
      await testApp.addOrganizationMember(receivingOrg, receivingOwner, "owner");
      await testApp.addOrganizationMember(receivingOrg, audience.actor, "member");
    });

    async function sharedResource(resourceType: TransferableResourceType) {
      const resourceId = await builders[resourceType](
        "Moving Target",
        audience.owner,
        audience.organizationId,
      );
      await grantResourceAudience(testApp, audience, resourceType, resourceId);
      return resourceId;
    }

    it.each(Object.keys(builders) as TransferableResourceType[])(
      "tells the %s's grantees and the losing organization's owner, with no email",
      async (resourceType) => {
        const resourceId = await sharedResource(resourceType);

        assertSuccess(
          await useCase.execute(audience.actor, resourceType, resourceId, receivingOrg),
        );

        expect(await audienceNotifications(testApp, audience)).toEqual(
          heardByAllButTheActor(audience, (recipientId) => ({
            type: "resource_moved_organization",
            recipientId,
            actorId: audience.actor,
            resourceType,
            resourceId,
            params: {
              resourceName: "Moving Target",
              organizationName: "Receiving Lab",
              organizationKind: "organization",
            },
          })),
        );
        expect(await audienceDeliveries(testApp, audience)).toEqual({
          owner: [],
          actor: [],
          admin: [],
          viewer: [],
        });
        expect(await notificationsFor(testApp, receivingOwner)).toEqual([]);
      },
    );

    it("tells a member of the losing organization whose grant on the device the move removes", async () => {
      const resourceId = await sharedResource("device");
      const labMember = await testApp.createTestUser({ name: "Lab member" });
      await testApp.addOrganizationMember(audience.organizationId, labMember, "member");
      await testApp.addResourceAdmin("device", resourceId, labMember);

      assertSuccess(await useCase.execute(audience.actor, "device", resourceId, receivingOrg));

      expect(await notificationsFor(testApp, labMember)).toEqual([
        expect.objectContaining({ type: "resource_moved_organization", resourceId }),
      ]);
    });

    it("writes nothing when the transfer is refused", async () => {
      const resourceId = await sharedResource("macro");
      const elsewhere = await testApp.createOrganization();

      assertFailure(await useCase.execute(audience.actor, "macro", resourceId, elsewhere));

      expect(await testApp.database.select().from(notifications)).toEqual([]);
    });

    it("marks a move into the mover's personal workspace as personal", async () => {
      const resourceId = await sharedResource("macro");
      const personal = await testApp.personalOrganizationId(audience.actor);
      const [workspace] = await testApp.database
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, personal));

      assertSuccess(await useCase.execute(audience.actor, "macro", resourceId, personal));

      const [row] = await notificationsFor(testApp, audience.viewer);
      expect(row.params).toEqual({
        resourceName: "Moving Target",
        organizationName: workspace.name,
        organizationKind: "personal",
      });
    });

    it("still moves the resource, telling nobody, when the members cannot be read", async () => {
      const resourceId = await sharedResource("macro");
      vi.spyOn(testApp.module.get(SharingRepository), "listMemberIds").mockResolvedValue(
        failure(AppError.internal("members unavailable")),
      );

      assertSuccess(await useCase.execute(audience.actor, "macro", resourceId, receivingOrg));

      expect(await owningOrgOf(resourceId)).toBe(receivingOrg);
      expect(await testApp.database.select().from(notifications)).toEqual([]);
    });

    it("still moves the resource when the notification cannot be stored", async () => {
      const resourceId = await sharedResource("macro");
      vi.spyOn(testApp.module.get(NotificationRepository), "insertMany").mockResolvedValue(
        failure(AppError.internal("notifications unavailable")),
      );

      assertSuccess(await useCase.execute(audience.actor, "macro", resourceId, receivingOrg));

      expect(await owningOrgOf(resourceId)).toBe(receivingOrg);
      expect(await testApp.database.select().from(notifications)).toEqual([]);
    });
  });
});
