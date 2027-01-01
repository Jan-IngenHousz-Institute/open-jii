import { faker } from "@faker-js/faker";

import {
  users,
  macros as macrosTable,
  profiles,
  accounts,
  apiKeys,
  passkeys,
  sessions,
  experimentMembers,
  invitations,
  organizationInvitations,
  organizationJoinRequests,
  organizations,
  organizationMembers,
  personalOrgSlug,
  personalOrgName,
  ensurePersonalOrganization,
  and,
  createSecondaryDatabase,
  eq,
  inArray,
  notificationDeliveries,
  notifications,
  resourceGrants,
  resourceVisits,
  sql,
  teamMembers,
  teams,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { AuthorizationService } from "../../../authorization/authorization.service";
import { assertFailure, assertSuccess } from "../../../common/utils/fp-utils";
import { IotDeviceGroupRepository } from "../../../iot/core/repositories/iot-device-group.repository";
import { CACHE_PORT } from "../../../macros/core/ports/cache.port";
import { MacroRepository } from "../../../macros/core/repositories/macro.repository";
import {
  livingOrgOwnerIdsSql,
  lockOrgOwnerships,
  lockStaffingGrants,
} from "../../../sharing/core/resource-staffing";
import { TestHarness } from "../../../test/test-harness";
import type { CreateUserProfileDto } from "../models/user.model";
import { UserRepository } from "./user.repository";

/** Closes an account in a transaction of its own, as the use case does. */
const closeAccount = (users: UserRepository, userId: string) =>
  users.transaction((tx) => users.delete(tx, userId));

const saveProfile = (users: UserRepository, userId: string, profile: CreateUserProfileDto) =>
  users.transaction((tx) => users.createOrUpdateUserProfile(tx, userId, profile));

describe("UserRepository", () => {
  const testApp = TestHarness.App;
  let repository: UserRepository;
  let testUserId: string;

  /** A resource authored by `creatorId`, owned by their personal org. */
  const createAuthoredResource = async (
    resourceType: "macro" | "protocol" | "workbook" | "device" | "device_group",
    creatorId: string,
  ) => {
    const name = `${resourceType} ${faker.string.uuid()}`;
    if (resourceType === "macro") return testApp.createMacro({ name, createdBy: creatorId });
    if (resourceType === "protocol") return testApp.createProtocol({ name, createdBy: creatorId });
    if (resourceType === "device") return testApp.createIotDevice({ name, createdBy: creatorId });
    if (resourceType === "device_group") {
      const created = await testApp.module
        .get(IotDeviceGroupRepository)
        .create({ name, description: null }, creatorId);
      assertSuccess(created);
      return created.value[0];
    }
    return testApp.createWorkbook({ name, createdBy: creatorId });
  };

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    repository = testApp.module.get(UserRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("create", () => {
    it("should create a new user", async () => {
      // Arrange
      const createUserDto = {
        name: "John Doe",
        email: "john.doe@example.com",
        emailVerified: true,
        image: "https://example.com/avatar.jpg",
      };

      // Act
      const result = await repository.create(createUserDto);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      const createdUsers = result.value;
      const user = createdUsers[0];

      expect(user).toMatchObject({
        id: expect.any(String) as string,
        name: createUserDto.name,
        email: createUserDto.email,
        emailVerified: createUserDto.emailVerified,
        image: createUserDto.image,
      });

      // Verify directly in database
      const dbResult = await testApp.database.select().from(users).where(eq(users.id, user.id));

      expect(dbResult.length).toBe(1);
      expect(dbResult[0]).toMatchObject({
        name: createUserDto.name,
        email: createUserDto.email,
        image: createUserDto.image,
      });
    });
  });

  describe("findOne", () => {
    it("should find a user by id", async () => {
      // Arrange
      const userEmail = faker.internet.email();
      const userId = await testApp.createTestUser({
        email: userEmail,
      });

      // Act
      const result = await repository.findOne(userId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      const user = result.value;
      expect(user).not.toBeNull();
      expect(user?.id).toBe(userId);
      expect(user?.email).toBe(userEmail);
    });

    it("should return null if user not found", async () => {
      // Arrange
      const nonExistentId = "00000000-0000-0000-0000-000000000000";

      // Act
      const result = await repository.findOne(nonExistentId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });

  describe("findByEmail", () => {
    it("should find a user by email", async () => {
      // Arrange
      const userEmail = faker.internet.email();
      const userId = await testApp.createTestUser({
        email: userEmail,
      });

      // Act
      const result = await repository.findByEmail(userEmail);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      const user = result.value;
      expect(user).not.toBeNull();
      expect(user?.id).toBe(userId);
      expect(user?.email).toBe(userEmail);
    });

    it("should return null if user not found by email", async () => {
      // Arrange
      const nonExistentEmail = "nonexistent@example.com";

      // Act
      const result = await repository.findByEmail(nonExistentEmail);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });

  describe("findIdByEmail", () => {
    it("finds an account whose address differs only in case", async () => {
      // What an OAuth sign-up leaves behind, against the lowercased address Better
      // Auth stores on the invitation.
      const userId = await testApp.createTestUser({ email: "Invitee@Example.com" });

      const result = await repository.findIdByEmail("invitee@example.com");

      assertSuccess(result);
      expect(result.value).toBe(userId);
    });

    it("returns null for an address with no account", async () => {
      const result = await repository.findIdByEmail("nobody@example.com");

      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });

  describe("findApiKeyState", () => {
    it("reads what decides whether a key still signs its owner in, and counts no request", async () => {
      const userId = await testApp.createTestUser({});
      const expiresAt = new Date("2027-01-01T00:00:00.000Z");
      const key = await testApp.createApiKey(userId, { enabled: false, expiresAt });

      const result = await repository.findApiKeyState(key.id);
      const [row] = await testApp.database.select().from(apiKeys).where(eq(apiKeys.id, key.id));

      assertSuccess(result);
      expect(result.value).toEqual({ referenceId: userId, enabled: false, expiresAt });
      expect(row.requestCount).toBe(key.requestCount);
      expect(row.lastRequest).toBe(key.lastRequest);
    });

    it("reads no state for a key that is gone", async () => {
      const result = await repository.findApiKeyState(faker.string.uuid());

      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });

  describe("findSignInMethods", () => {
    async function addPasskey(userId: string) {
      const [row] = await testApp.database
        .insert(passkeys)
        .values({
          publicKey: "public-key",
          userId,
          credentialID: faker.string.uuid(),
          deviceType: "singleDevice",
        })
        .returning({ id: passkeys.id });
      return row.id;
    }

    async function addAccount(userId: string, providerId: string) {
      const [row] = await testApp.database
        .insert(accounts)
        .values({ userId, providerId, accountId: faker.string.numeric(8) })
        .returning({ id: accounts.id });
      return row.id;
    }

    it("reads a verified email account with nothing else", async () => {
      const userId = await testApp.createTestUser({
        email: "researcher@example.com",
        emailVerified: true,
      });

      const result = await repository.findSignInMethods(userId);

      assertSuccess(result);
      expect(result.value).toEqual({
        email: "researcher@example.com",
        emailVerified: true,
        passkeyCount: 0,
        passkeyIds: [],
        accountIds: [],
      });
    });

    it("reads the person's passkeys and connected accounts", async () => {
      const userId = await testApp.createTestUser({ email: "0000-0002-1825-0097" });
      const passkeyIds = [await addPasskey(userId), await addPasskey(userId)];
      const accountIds = [await addAccount(userId, "github"), await addAccount(userId, "orcid")];

      const result = await repository.findSignInMethods(userId);

      assertSuccess(result);
      expect(result.value).toEqual({
        email: "0000-0002-1825-0097",
        emailVerified: false,
        passkeyCount: 2,
        passkeyIds: expect.arrayContaining(passkeyIds) as string[],
        accountIds: expect.arrayContaining(accountIds) as string[],
      });
      expect(result.value?.passkeyIds).toHaveLength(2);
      expect(result.value?.accountIds).toHaveLength(2);
    });

    it("leaves out another person's passkeys and accounts", async () => {
      const otherId = await testApp.createTestUser({});
      await addPasskey(otherId);
      await addAccount(otherId, "github");

      const result = await repository.findSignInMethods(testUserId);

      assertSuccess(result);
      expect(result.value).toMatchObject({ passkeyCount: 0, passkeyIds: [], accountIds: [] });
    });

    it("returns null for a user that does not exist", async () => {
      const result = await repository.findSignInMethods(faker.string.uuid());

      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });

  describe("findOrcidId", () => {
    async function addAccount(userId: string, providerId: string, accountId: string, at?: Date) {
      const [row] = await testApp.database
        .insert(accounts)
        .values({ userId, providerId, accountId, ...(at && { createdAt: at }) })
        .returning({ id: accounts.id });
      return row.id;
    }

    it("returns null for a person with no connected account", async () => {
      const result = await repository.findOrcidId(testUserId);

      assertSuccess(result);
      expect(result.value).toBeNull();
    });

    it("returns null for a person with only GitHub connected", async () => {
      await addAccount(testUserId, "github", "0000-0002-1825-0097");

      const result = await repository.findOrcidId(testUserId);

      assertSuccess(result);
      expect(result.value).toBeNull();
    });

    it.each(["0000-0002-1825-0097", "0000-0002-9079-593X"])(
      "returns the ORCID account's iD %s as stored",
      async (orcidId) => {
        await addAccount(testUserId, "github", "12345678");
        await addAccount(testUserId, "orcid", orcidId);

        const result = await repository.findOrcidId(testUserId);

        assertSuccess(result);
        expect(result.value).toBe(orcidId);
      },
    );

    it("returns the older of two ORCID accounts", async () => {
      await addAccount(testUserId, "orcid", "0000-0002-9079-593X", new Date("2026-02-01"));
      await addAccount(testUserId, "orcid", "0000-0002-1825-0097", new Date("2026-01-01"));

      const result = await repository.findOrcidId(testUserId);

      assertSuccess(result);
      expect(result.value).toBe("0000-0002-1825-0097");
    });

    it("leaves out another person's ORCID account", async () => {
      const otherId = await testApp.createTestUser({});
      await addAccount(otherId, "orcid", "0000-0002-1825-0097");

      const result = await repository.findOrcidId(testUserId);

      assertSuccess(result);
      expect(result.value).toBeNull();
    });

    it("returns null once the ORCID account is removed", async () => {
      const accountId = await addAccount(testUserId, "orcid", "0000-0002-1825-0097");
      await testApp.database.delete(accounts).where(eq(accounts.id, accountId));

      const result = await repository.findOrcidId(testUserId);

      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });

  describe("findPendingOrganizationInvitationsToNotify", () => {
    const INVITEE_EMAIL = "Invitee@Example.com";
    let inviteeId: string;
    let inviterId: string;
    let organizationId: string;

    beforeEach(async () => {
      inviteeId = await testApp.createTestUser({ email: INVITEE_EMAIL.toLowerCase() });
      inviterId = await testApp.createTestUser({ name: "Ivy Inviter" });
      organizationId = await testApp.createOrganization("Photosynthesis Lab");
    });

    const seedInvitation = (options: { expiresAt?: Date; status?: string } = {}) =>
      testApp.addOrganizationInvitation({
        organizationId,
        email: INVITEE_EMAIL,
        inviterId,
        ...options,
      });

    it("returns every waiting invitation with its organization name", async () => {
      const first = await seedInvitation();
      const secondOrganizationId = await testApp.createOrganization("Canopy Lab");
      const second = await testApp.addOrganizationInvitation({
        organizationId: secondOrganizationId,
        email: INVITEE_EMAIL,
        inviterId,
        role: "admin",
      });

      const result = await repository.findPendingOrganizationInvitationsToNotify(
        inviteeId,
        INVITEE_EMAIL,
      );

      assertSuccess(result);
      expect(result.value).toEqual(
        expect.arrayContaining([
          {
            id: first.id,
            organizationId,
            inviterId,
            role: "member",
            organizationName: "Photosynthesis Lab",
          },
          {
            id: second.id,
            organizationId: secondOrganizationId,
            inviterId,
            role: "admin",
            organizationName: "Canopy Lab",
          },
        ]),
      );
      expect(result.value).toHaveLength(2);
    });

    it("matches an address that differs only in case", async () => {
      const seeded = await seedInvitation();

      // Better Auth lowercases the invitation address; the account may carry any case.
      const result = await repository.findPendingOrganizationInvitationsToNotify(
        inviteeId,
        INVITEE_EMAIL.toUpperCase(),
      );

      assertSuccess(result);
      expect(result.value.map(({ id }) => id)).toEqual([seeded.id]);
    });

    it("leaves out a lapsed invitation", async () => {
      await seedInvitation({ expiresAt: new Date(Date.now() - 1000) });

      const result = await repository.findPendingOrganizationInvitationsToNotify(
        inviteeId,
        INVITEE_EMAIL,
      );

      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    it("leaves out a cancelled invitation", async () => {
      await seedInvitation({ status: "canceled" });

      const result = await repository.findPendingOrganizationInvitationsToNotify(
        inviteeId,
        INVITEE_EMAIL,
      );

      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    it("leaves out somebody else's invitation", async () => {
      await seedInvitation();

      const result = await repository.findPendingOrganizationInvitationsToNotify(
        inviteeId,
        "stranger@example.com",
      );

      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    it("leaves out an invitation the user already has a notification for", async () => {
      const told = await seedInvitation();
      const secondOrganizationId = await testApp.createOrganization("Canopy Lab");
      const untold = await testApp.addOrganizationInvitation({
        organizationId: secondOrganizationId,
        email: INVITEE_EMAIL,
        inviterId,
      });
      // The row the invite-time hook, or an earlier sign-in, would have written.
      await testApp.database.insert(notifications).values({
        recipientId: inviteeId,
        type: "organization_invitation_received",
        params: { organizationName: "Photosynthesis Lab", role: "member" },
        dedupeKey: `organization_invitation_received:${told.id}`,
      });

      const result = await repository.findPendingOrganizationInvitationsToNotify(
        inviteeId,
        INVITEE_EMAIL,
      );

      assertSuccess(result);
      expect(result.value.map(({ id }) => id)).toEqual([untold.id]);
    });
  });

  describe("moveInvitations", () => {
    const OLD_EMAIL = "amara@knust.edu.gh";
    const NEW_EMAIL = "amara@wur.nl";
    let inviterId: string;
    let organizationId: string;
    let accountId: string;

    beforeEach(async () => {
      inviterId = await testApp.createTestUser({ name: "Ivy Inviter" });
      organizationId = await testApp.createOrganization("Photosynthesis Lab");
      accountId = await testApp.createTestUser({ email: OLD_EMAIL });
    });

    /** The account has changed to `to`, and its invitations are carried after it. */
    const move = async (from: string, to: string) => {
      await testApp.database.update(users).set({ email: to }).where(eq(users.id, accountId));
      return repository.moveInvitations(accountId, from, to);
    };

    const organizationInvitation = async (id: string) => {
      const [row] = await testApp.database
        .select({
          email: organizationInvitations.email,
          invitedEmail: organizationInvitations.invitedEmail,
          status: organizationInvitations.status,
        })
        .from(organizationInvitations)
        .where(eq(organizationInvitations.id, id));
      return row;
    };

    const experimentInvitation = async (id: string) => {
      const [row] = await testApp.database
        .select({ email: invitations.email, status: invitations.status })
        .from(invitations)
        .where(eq(invitations.id, id));
      return row;
    };

    const inviteToExperiment = async (email: string, status?: "accepted" | "revoked") => {
      const { experiment } = await testApp.createExperiment({
        name: `Leaf Spectra ${crypto.randomUUID()}`,
        userId: inviterId,
      });
      return inviteToResource(experiment.id, email, status);
    };

    const inviteToResource = async (
      resourceId: string,
      email: string,
      status?: "accepted" | "revoked",
    ) => {
      const [row] = await testApp.database
        .insert(invitations)
        .values({
          resourceType: "experiment",
          resourceId,
          email,
          invitedBy: inviterId,
          ...(status ? { status } : {}),
        })
        .returning();
      return row;
    };

    it("moves a pending invitation for the old address and records where it was sent", async () => {
      const pending = await testApp.addOrganizationInvitation({
        organizationId,
        email: OLD_EMAIL,
        inviterId,
      });

      const result = await move("Amara@KNUST.edu.gh", NEW_EMAIL);

      assertSuccess(result);
      expect(result.value).toEqual({ held: true, moved: 1, retired: 0 });
      expect(await organizationInvitation(pending.id)).toEqual({
        email: NEW_EMAIL,
        invitedEmail: OLD_EMAIL,
        status: "pending",
      });
    });

    it("keeps the address it was first sent to through a second move and a move back", async () => {
      const pending = await testApp.addOrganizationInvitation({
        organizationId,
        email: OLD_EMAIL,
        inviterId,
      });

      assertSuccess(await move(OLD_EMAIL, NEW_EMAIL));
      assertSuccess(await move(NEW_EMAIL, "amara@uu.nl"));
      expect(await organizationInvitation(pending.id)).toEqual({
        email: "amara@uu.nl",
        invitedEmail: OLD_EMAIL,
        status: "pending",
      });

      assertSuccess(await move("amara@uu.nl", OLD_EMAIL));
      expect(await organizationInvitation(pending.id)).toEqual({
        email: OLD_EMAIL,
        invitedEmail: OLD_EMAIL,
        status: "pending",
      });
    });

    it("leaves a lapsed, an answered and another address's invitation where they are", async () => {
      const lapsed = await testApp.addOrganizationInvitation({
        organizationId,
        email: OLD_EMAIL,
        inviterId,
        expiresAt: new Date(Date.now() - 1000),
      });
      const accepted = await testApp.addOrganizationInvitation({
        organizationId: await testApp.createOrganization("Canopy Lab"),
        email: OLD_EMAIL,
        inviterId,
        status: "accepted",
      });
      const rejected = await testApp.addOrganizationInvitation({
        organizationId: await testApp.createOrganization("Stomata Lab"),
        email: OLD_EMAIL,
        inviterId,
        status: "rejected",
      });
      const someoneElses = await testApp.addOrganizationInvitation({
        organizationId: await testApp.createOrganization("Root Lab"),
        email: "lukas@wur.nl",
        inviterId,
      });
      const acceptedExperiment = await inviteToExperiment(OLD_EMAIL, "accepted");
      const revokedExperiment = await inviteToExperiment(OLD_EMAIL, "revoked");

      const result = await move(OLD_EMAIL, NEW_EMAIL);

      assertSuccess(result);
      expect(result.value).toEqual({ held: true, moved: 0, retired: 0 });
      for (const [id, status] of [
        [lapsed.id, "pending"],
        [accepted.id, "accepted"],
        [rejected.id, "rejected"],
      ]) {
        expect(await organizationInvitation(id)).toEqual({
          email: OLD_EMAIL,
          invitedEmail: null,
          status,
        });
      }
      expect((await organizationInvitation(someoneElses.id)).email).toBe("lukas@wur.nl");
      expect(await experimentInvitation(acceptedExperiment.id)).toEqual({
        email: OLD_EMAIL,
        status: "accepted",
      });
      expect(await experimentInvitation(revokedExperiment.id)).toEqual({
        email: OLD_EMAIL,
        status: "revoked",
      });
    });

    it("cancels the old address's invitation where the organization already invited the new one", async () => {
      const alreadyInvited = await testApp.addOrganizationInvitation({
        organizationId,
        email: NEW_EMAIL,
        inviterId,
      });
      const duplicate = await testApp.addOrganizationInvitation({
        organizationId,
        email: OLD_EMAIL,
        inviterId,
      });
      const moves = await testApp.addOrganizationInvitation({
        organizationId: await testApp.createOrganization("Canopy Lab"),
        email: OLD_EMAIL,
        inviterId,
      });

      const result = await move(OLD_EMAIL, NEW_EMAIL);

      assertSuccess(result);
      expect(result.value).toEqual({ held: true, moved: 1, retired: 1 });
      expect(await organizationInvitation(duplicate.id)).toEqual({
        email: OLD_EMAIL,
        invitedEmail: null,
        status: "canceled",
      });
      expect(await organizationInvitation(moves.id)).toMatchObject({
        email: NEW_EMAIL,
        status: "pending",
      });
      expect(await organizationInvitation(alreadyInvited.id)).toEqual({
        email: NEW_EMAIL,
        invitedEmail: null,
        status: "pending",
      });
    });

    it("moves an experiment invitation to the new address", async () => {
      const pending = await inviteToExperiment(OLD_EMAIL);

      const result = await move("Amara@KNUST.edu.gh", NEW_EMAIL);

      assertSuccess(result);
      expect(result.value).toEqual({ held: true, moved: 1, retired: 0 });
      expect(await experimentInvitation(pending.id)).toEqual({
        email: NEW_EMAIL,
        status: "pending",
      });
    });

    it("revokes the old address's experiment invitation where the new one is invited to the same", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Leaf Spectra",
        userId: inviterId,
      });
      const alreadyInvited = await inviteToResource(experiment.id, NEW_EMAIL);
      const duplicate = await inviteToResource(experiment.id, OLD_EMAIL);
      const moves = await inviteToExperiment(OLD_EMAIL);

      const result = await move(OLD_EMAIL, NEW_EMAIL);

      assertSuccess(result);
      expect(result.value).toEqual({ held: true, moved: 1, retired: 1 });
      expect(await experimentInvitation(duplicate.id)).toEqual({
        email: OLD_EMAIL,
        status: "revoked",
      });
      expect(await experimentInvitation(moves.id)).toEqual({ email: NEW_EMAIL, status: "pending" });
      expect(await experimentInvitation(alreadyInvited.id)).toEqual({
        email: NEW_EMAIL,
        status: "pending",
      });
    });
    it("moves nothing while the account holds another address", async () => {
      const organizationRow = await testApp.addOrganizationInvitation({
        organizationId,
        email: OLD_EMAIL,
        inviterId,
      });
      const experimentRow = await inviteToExperiment(OLD_EMAIL);
      await testApp.database
        .update(users)
        .set({ email: "amara@uu.nl" })
        .where(eq(users.id, accountId));

      const result = await repository.moveInvitations(accountId, OLD_EMAIL, NEW_EMAIL);

      assertSuccess(result);
      expect(result.value).toEqual({ held: false, moved: 0, retired: 0 });
      expect(await organizationInvitation(organizationRow.id)).toEqual({
        email: OLD_EMAIL,
        invitedEmail: null,
        status: "pending",
      });
      expect(await experimentInvitation(experimentRow.id)).toEqual({
        email: OLD_EMAIL,
        status: "pending",
      });
    });

    it("moves nothing for an account that has been deleted", async () => {
      const organizationRow = await testApp.addOrganizationInvitation({
        organizationId,
        email: OLD_EMAIL,
        inviterId,
      });
      await testApp.database.update(users).set({ email: NEW_EMAIL }).where(eq(users.id, accountId));
      await testApp.database
        .update(profiles)
        .set({ deletedAt: new Date() })
        .where(eq(profiles.userId, accountId));

      const result = await repository.moveInvitations(accountId, OLD_EMAIL, NEW_EMAIL);

      assertSuccess(result);
      expect(result.value).toEqual({ held: false, moved: 0, retired: 0 });
      expect((await organizationInvitation(organizationRow.id)).email).toBe(OLD_EMAIL);
    });

    it("records the address an experiment invitation was sent to, through a second move", async () => {
      const pending = await inviteToExperiment(OLD_EMAIL);
      const sentTo = async () => {
        const [row] = await testApp.database
          .select({ email: invitations.email, invitedEmail: invitations.invitedEmail })
          .from(invitations)
          .where(eq(invitations.id, pending.id));
        return row;
      };

      assertSuccess(await move(OLD_EMAIL, NEW_EMAIL));
      expect(await sentTo()).toEqual({ email: NEW_EMAIL, invitedEmail: OLD_EMAIL });

      assertSuccess(await move(NEW_EMAIL, "amara@uu.nl"));
      expect(await sentTo()).toEqual({ email: "amara@uu.nl", invitedEmail: OLD_EMAIL });
    });
  });

  describe("search", () => {
    const search = (query: string, page: { limit?: number; offset?: number } = {}) =>
      repository.search({ query, limit: page.limit ?? 20, offset: page.offset ?? 0 });

    it("should search users by name", async () => {
      // Arrange
      // Search is trigram-fuzzy and the ambient test user gets a random real name, so a
      // plain "Alice" also matches a generated "Alison" or "Aliya". The suffix keeps the
      // term unique; at 10 chars even a generated literal "Alice" falls under pg_trgm's
      // 0.3 similarity threshold, so do not shorten it.
      const firstName = `Alice${faker.string.alphanumeric(10)}`;
      await testApp.createTestUser({
        name: `${firstName} Smith`,
        email: `${firstName.toLowerCase()}@example.com`,
      });
      await testApp.createTestUser({
        name: "Bob Johnson",
        email: "bob@example.com",
      });

      // Act
      const result = await search(firstName);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      const foundUsers = result.value;
      expect(foundUsers.length).toBe(1);
      expect(foundUsers[0].firstName).toBe(firstName);
      expect(foundUsers[0].lastName).toBe("Smith");
    });

    it("computes exact-email evidence in the search statement, independently of name matches", async () => {
      const email = "exact-evidence@example.test";
      const exactId = await testApp.createTestUser({ name: "Zelda Target", email });
      const nameId = await testApp.createTestUser({ name: `${email} Candidate` });
      const select = vi.spyOn(testApp.database, "select");
      const result = await search(email.toUpperCase());
      assertSuccess(result);
      expect(result.value).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ userId: exactId, matchedEmail: true }),
          expect.objectContaining({ userId: nameId, matchedEmail: false }),
        ]),
      );
      expect(select).toHaveBeenCalledTimes(1);
      select.mockRestore();
    });

    it("finds a user by their complete email address, in any case", async () => {
      const email = `alice${faker.string.alphanumeric(10).toLowerCase()}@example.com`;
      const userId = await testApp.createTestUser({ name: "Alice Smith", email });
      await testApp.createTestUser({ name: "Bob Johnson", email: "bob@example.com" });

      const exact = await search(email);
      const upperCased = await search(email.toUpperCase());

      assertSuccess(exact);
      assertSuccess(upperCased);
      expect(exact.value.map((user) => user.userId)).toEqual([userId]);
      expect(upperCased.value.map((user) => user.userId)).toEqual([userId]);
    });

    it.each([
      ["a local-part fragment", "zorptas"],
      ["the whole local part", "zorptastic"],
      ["the domain", "@zorpmail.example"],
      ["an address missing one character", "zorptastic@zorpmail.exampl"],
    ])("does not match an address by %s", async (_label, query) => {
      const userId = await testApp.createTestUser({
        name: "Zelda Quux",
        email: "zorptastic@zorpmail.example",
      });

      const result = await search(query);

      assertSuccess(result);
      expect(result.value.map((user) => user.userId)).not.toContain(userId);
    });

    it("should search users with partial name match", async () => {
      // Arrange
      const firstName = `Alice${faker.string.alphanumeric(10)}`;
      await testApp.createTestUser({
        name: `${firstName} Smith`,
        email: `${firstName.toLowerCase()}@example.com`,
      });
      await testApp.createTestUser({
        name: `${firstName} Johnson`,
        email: `${firstName.toLowerCase()}.johnson@example.com`,
      });

      // Act
      const result = await search(firstName);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      const foundUsers = result.value;
      expect(foundUsers.length).toBe(2);
      expect(foundUsers.every((u) => u.firstName === firstName)).toBe(true);
    });

    it("should apply limit and offset for pagination", async () => {
      // Arrange
      for (let i = 0; i < 5; i++) {
        await testApp.createTestUser({
          name: `Pagewright ${i}`,
          email: `user${i}@example.com`,
        });
      }

      // Act
      const firstPageResult = await search("Pagewright", { limit: 2, offset: 0 });
      const secondPageResult = await search("Pagewright", { limit: 2, offset: 2 });

      // Assert
      assertSuccess(firstPageResult);
      assertSuccess(secondPageResult);
      expect(firstPageResult.value.length).toBe(2);
      expect(secondPageResult.value.length).toBe(2);
      const firstPageIds = firstPageResult.value.map((u) => u.userId);
      const secondPageIds = secondPageResult.value.map((u) => u.userId);
      expect(firstPageIds.some((id) => secondPageIds.includes(id))).toBe(false);
    });

    it("should return empty array if no users match the search query", async () => {
      // Act
      const result = await search("nonexistentuser");

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    it("should search users by last name", async () => {
      await testApp.createTestUser({
        name: "Barnaby Figglesworth",
        email: "barnaby@example.com",
      });

      const result = await search("figglesworth");

      assertSuccess(result);
      expect(result.value.some((user) => user.lastName === "Figglesworth")).toBe(true);
    });

    it("should tolerate a typo via trigram matching", async () => {
      await testApp.createTestUser({
        name: "Maxwell Thornberry",
        email: "maxwell@example.com",
      });

      const result = await search("thornbery");

      assertSuccess(result);
      expect(result.value.some((user) => user.lastName === "Thornberry")).toBe(true);
    });

    it("should match a name prefix via substring search", async () => {
      await testApp.createTestUser({
        name: "Barnaby Figglesworth",
        email: "prefixcase@example.com",
      });

      const result = await search("barn");

      assertSuccess(result);
      expect(result.value.some((user) => user.firstName === "Barnaby")).toBe(true);
    });

    it("should exclude deactivated and soft-deleted users, by name and by address", async () => {
      await testApp.createTestUser({
        name: "Ghosty Inactive",
        email: "inactive@example.com",
        activated: false,
      });
      await testApp.createTestUser({
        name: "Removed Person",
        email: "removed@example.com",
        deletedAt: new Date(),
      });

      const results = await Promise.all(
        ["ghosty", "removed", "inactive@example.com", "removed@example.com"].map((query) =>
          search(query),
        ),
      );

      for (const result of results) {
        assertSuccess(result);
        expect(
          result.value.some((user) => ["Ghosty", "Removed", "Unknown"].includes(user.firstName)),
        ).toBe(false);
      }
    });
  });

  describe("findDiscoverable", () => {
    it("resolves a live, activated account", async () => {
      const userId = await testApp.createTestUser({});

      const result = await repository.findDiscoverable(userId);

      assertSuccess(result);
      expect(result.value?.id).toBe(userId);
    });

    it.each([
      ["deactivated", { activated: false }],
      ["soft-deleted", { deletedAt: new Date() }],
      ["without a profile", { createProfile: false }],
    ])("does not resolve an account %s", async (_label, options) => {
      const userId = await testApp.createTestUser(options);

      const result = await repository.findDiscoverable(userId);

      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });

  describe("update", () => {
    it("should update a user", async () => {
      // Arrange
      const updateData = {
        name: "Updated Name",
        image: "https://example.com/new-avatar.jpg",
      };

      // Act
      const result = await repository.update(testUserId, updateData);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      const updatedUsers = result.value;
      const updatedUser = updatedUsers[0];

      expect(updatedUser).toMatchObject({
        id: testUserId,
        name: updateData.name,
        image: updateData.image,
      });

      // Verify in database
      const dbResult = await testApp.database.select().from(users).where(eq(users.id, testUserId));

      expect(dbResult[0]).toMatchObject(updateData);
    });
  });

  describe("isOnlyAdminOfAnyResources", () => {
    it("should return false when user is not an admin of any experiments", async () => {
      // Arrange
      const userId = await testApp.createTestUser({
        email: "nonadmin@example.com",
      });

      // Act
      const result = await repository.isOnlyAdminOfAnyResources(userId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBe(false);
    });

    it("should return false when user is admin but other admins exist", async () => {
      // Arrange
      const admin1Id = await testApp.createTestUser({
        email: "admin1@example.com",
      });
      const admin2Id = await testApp.createTestUser({
        email: "admin2@example.com",
      });

      const { experiment } = await testApp.createExperiment({
        name: "Shared Admin Experiment",
        userId: admin1Id,
      });

      // Add second admin (first admin is added automatically by createExperiment)
      await testApp.addExperimentAdmin(experiment.id, admin2Id);

      // Act
      const result = await repository.isOnlyAdminOfAnyResources(admin1Id);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBe(false);
    });

    it("should return true when user is the only admin of an experiment", async () => {
      // Arrange
      const soloAdminId = await testApp.createTestUser({
        email: "soloadmin@example.com",
      });
      const memberId = await testApp.createTestUser({
        email: "member@example.com",
      });

      const { experiment } = await testApp.createExperiment({
        name: "Solo Admin Experiment",
        userId: soloAdminId,
      });

      // Add a regular member (solo admin is already added by createExperiment)
      await testApp.addExperimentCollaborator(experiment.id, memberId);

      // Act
      const result = await repository.isOnlyAdminOfAnyResources(soloAdminId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBe(true);
    });

    it("should return true when user is sole admin of at least one experiment among many", async () => {
      // Arrange
      const userId = await testApp.createTestUser({
        email: "multiadmin@example.com",
      });
      const otherAdminId = await testApp.createTestUser({
        email: "otheradmin@example.com",
      });

      // Experiment 1: user is sole admin
      await testApp.createExperiment({
        name: "Sole Admin Experiment",
        userId: userId,
      });

      // Experiment 2: user shares admin role
      const { experiment: experiment2 } = await testApp.createExperiment({
        name: "Shared Admin Experiment",
        userId: userId,
      });
      await testApp.addExperimentAdmin(experiment2.id, otherAdminId);

      // Act
      const result = await repository.isOnlyAdminOfAnyResources(userId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBe(true);
    });

    it("should return true when the only other admin is deactivated", async () => {
      // Arrange
      const activeAdminId = await testApp.createTestUser({
        email: "activeadmin@example.com",
      });
      const deactivatedAdminId = await testApp.createTestUser({
        email: "deactivatedadmin@example.com",
        activated: false,
      });

      const { experiment } = await testApp.createExperiment({
        name: "Deactivated Co-Admin Experiment",
        userId: activeAdminId,
      });

      // A second admin exists but has stepped away, so the active user is still the
      // only cover and deletion stays blocked.
      await testApp.addExperimentAdmin(experiment.id, deactivatedAdminId);

      // Act
      const result = await repository.isOnlyAdminOfAnyResources(activeAdminId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBe(true);
    });

    it("should return true when the only other admin's account is closed", async () => {
      const activeAdminId = await testApp.createTestUser({ email: "active-vs-closed@example.com" });
      const closedAdminId = await testApp.createTestUser({
        email: "closedadmin@example.com",
        deletedAt: new Date(),
      });

      const { experiment } = await testApp.createExperiment({
        name: "Closed Co-Admin Experiment",
        userId: activeAdminId,
      });
      await testApp.addExperimentAdmin(experiment.id, closedAdminId);

      const result = await repository.isOnlyAdminOfAnyResources(activeAdminId);

      assertSuccess(result);
      expect(result.value).toBe(true);
    });

    it("should return true for a deactivated user who is the only admin", async () => {
      // Still blocked, so the hand-off flow remains their way out.
      const soleAdminId = await testApp.createTestUser({ email: "deactivated-sole@example.com" });
      const { experiment } = await testApp.createExperiment({
        name: "Deactivated Sole Admin Experiment",
        userId: soleAdminId,
      });
      expect(experiment.id).toBeDefined();
      await testApp.database
        .update(profiles)
        .set({ activated: false })
        .where(eq(profiles.userId, soleAdminId));

      const result = await repository.isOnlyAdminOfAnyResources(soleAdminId);

      assertSuccess(result);
      expect(result.value).toBe(true);
    });

    it("should return false when user is only a member, not an admin", async () => {
      // Arrange
      const adminId = await testApp.createTestUser({
        email: "admin@example.com",
      });
      const memberId = await testApp.createTestUser({
        email: "justmember@example.com",
      });

      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment",
        userId: adminId,
      });

      // Add member (admin is already added by createExperiment)
      await testApp.addExperimentCollaborator(experiment.id, memberId);

      // Act
      const result = await repository.isOnlyAdminOfAnyResources(memberId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBe(false);
    });

    // The query moved from `experiment_members.role='admin'` to direct admin/owner
    // user grants. These pin down the edges of that source.
    it("ignores an organization grant — it is not an answerable owner", async () => {
      const soloAdminId = await testApp.createTestUser({ email: "solo-org@example.com" });
      const orgMemberId = await testApp.createTestUser({ email: "org-member@example.com" });

      const { experiment } = await testApp.createExperiment({
        name: "Org-granted Experiment",
        userId: soloAdminId,
      });
      const orgId = await testApp.createOrganization();
      await testApp.addOrganizationMember(orgId, orgMemberId, "admin");
      await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: experiment.id,
        granteeType: "organization",
        granteeId: orgId,
        role: "admin",
      });

      // The org grant confers admin capability through can(), but it does not make
      // any individual accountable, so the sole admin stays blocked.
      const soleAdmin = await repository.isOnlyAdminOfAnyResources(soloAdminId);
      assertSuccess(soleAdmin);
      expect(soleAdmin.value).toBe(true);

      // ...and it does not turn the org's members into blocked admins either.
      const viaOrg = await repository.isOnlyAdminOfAnyResources(orgMemberId);
      assertSuccess(viaOrg);
      expect(viaOrg.value).toBe(false);
    });

    it("does not count a contributing collaborator as an admin", async () => {
      const soloAdminId = await testApp.createTestUser({ email: "solo-mirror@example.com" });
      const contributorId = await testApp.createTestUser({ email: "mirror@example.com" });

      const { experiment } = await testApp.createExperiment({
        name: "Contributor Only Experiment",
        userId: soloAdminId,
      });
      // A `viewer` grant contributes; only `admin`/`owner` staff an experiment, so
      // this collaborator is not what stands between it and having no admin.
      await testApp.addExperimentCollaborator(experiment.id, contributorId);

      const result = await repository.isOnlyAdminOfAnyResources(contributorId);
      assertSuccess(result);
      expect(result.value).toBe(false);

      const soleAdmin = await repository.isOnlyAdminOfAnyResources(soloAdminId);
      assertSuccess(soleAdmin);
      expect(soleAdmin.value).toBe(true);
    });

    // The blocker covers every shareable type: each is owned by an organization, so
    // each can be left with nobody answerable for it.
    it.each(["macro", "protocol", "workbook", "device", "device_group"] as const)(
      "blocks on a sole-admin %s, and stops blocking once a second admin exists",
      async (resourceType) => {
        const creatorId = await testApp.createTestUser({ email: `${resourceType}@example.com` });
        const resource = await createAuthoredResource(resourceType, creatorId);

        const blocked = await repository.isOnlyAdminOfAnyResources(creatorId);
        assertSuccess(blocked);
        expect(blocked.value).toBe(true);

        const coAdminId = await testApp.createTestUser({
          email: `${resourceType}-co-admin@example.com`,
        });
        await testApp.addResourceAdmin(resourceType, resource.id, coAdminId);

        const cleared = await repository.isOnlyAdminOfAnyResources(creatorId);
        assertSuccess(cleared);
        expect(cleared.value).toBe(false);
      },
    );

    it("blocks on a 'member,owner' membership, which the matrix reads as ownership", async () => {
      const org = await testApp.createOrganization();
      const multiOwner = await testApp.createTestUser({ email: "multi-owner@example.com" });
      // The last-owner check must agree with the authorization matrix on legacy rows.
      await testApp.addOrganizationMember(org, multiOwner, "member,owner" as "owner");
      await testApp.createMacro({
        name: `Multi ${faker.string.uuid()}`,
        createdBy: multiOwner,
        organizationId: org,
      });

      const result = await repository.isOnlyAdminOfAnyResources(multiOwner);
      assertSuccess(result);
      expect(result.value).toBe(true);
    });

    it("blocks on a device whose owning org has no living owner but which the user administers", async () => {
      // The husk prong, on a device: the owning org's owner is gone, so the admin
      // grant is the only thing keeping the device administrable — and an
      // unadministrable device is a live AWS Thing and certificate nobody can
      // revoke.
      const org = await testApp.createOrganization();
      const adminId = await testApp.createTestUser({ email: "device-husk-admin@example.com" });
      const device = await testApp.createIotDevice({ createdBy: adminId, organizationId: org });
      await testApp.addResourceAdmin("device", device.id, adminId);

      const result = await repository.isOnlyAdminOfAnyResources(adminId);
      assertSuccess(result);
      expect(result.value).toBe(true);
    });

    it("names the device by its serial number when it was never given a name", async () => {
      const ownerId = await testApp.createTestUser({ email: "unnamed-device@example.com" });
      const device = await testApp.createIotDevice({
        createdBy: ownerId,
        name: null,
        serialNumber: "SN-UNNAMED-1",
      });

      const result = await repository.findSoleAdminResources(ownerId);
      assertSuccess(result);
      expect(result.value).toEqual([
        { resourceType: "device", id: device.id, name: "SN-UNNAMED-1", status: null },
      ]);
    });
  });

  describe("findSoleOwnedOrganizations", () => {
    it("names a shared organization whose only living owner is the user", async () => {
      const org = await testApp.createOrganization("Sole Owned Lab", { slug: "sole-owned-lab" });
      await testApp.addOrganizationMember(org, testUserId, "owner");

      const result = await repository.findSoleOwnedOrganizations(testUserId);

      assertSuccess(result);
      expect(result.value).toEqual([{ id: org, name: "Sole Owned Lab", slug: "sole-owned-lab" }]);
    });

    // Parity with the last-owner protection on leaving an organization, which fires
    // regardless of what the organization holds. Always actionable: promote another
    // owner, or delete the (empty) organization.
    it("names an organization that owns nothing at all", async () => {
      const org = await testApp.createOrganization();
      await testApp.addOrganizationMember(org, testUserId, "owner");

      const result = await repository.findSoleOwnedOrganizations(testUserId);

      assertSuccess(result);
      expect(result.value.map((o) => o.id)).toEqual([org]);
    });

    it("does not name an organization that has a second living owner", async () => {
      const org = await testApp.createOrganization();
      const coOwner = await testApp.createTestUser({ email: "co-owner-lives@example.com" });
      await testApp.addOrganizationMember(org, testUserId, "owner");
      await testApp.addOrganizationMember(org, coOwner, "owner");

      const result = await repository.findSoleOwnedOrganizations(testUserId);

      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    // The co-owner's account is closed, so nobody answerable is left but this user.
    it("names it again once the second owner's account is closed", async () => {
      const org = await testApp.createOrganization();
      const closedCoOwner = await testApp.createTestUser({
        email: "co-owner-closed@example.com",
        deletedAt: new Date(),
      });
      await testApp.addOrganizationMember(org, testUserId, "owner");
      await testApp.addOrganizationMember(org, closedCoOwner, "owner");

      const result = await repository.findSoleOwnedOrganizations(testUserId);

      assertSuccess(result);
      expect(result.value.map((o) => o.id)).toEqual([org]);
    });

    // Admins can act on everything the organization holds, but only an owner can hand
    // out the owner role — so an organization left with admins alone could never
    // regain one. Answerability is what this blocker is about, not access.
    it("still names it when the only other members are admins", async () => {
      const org = await testApp.createOrganization();
      const orgAdmin = await testApp.createTestUser({ email: "org-admin-only@example.com" });
      const plainMember = await testApp.createTestUser({ email: "org-plain-member@example.com" });
      await testApp.addOrganizationMember(org, testUserId, "owner");
      await testApp.addOrganizationMember(org, orgAdmin, "admin");
      await testApp.addOrganizationMember(org, plainMember, "member");

      const result = await repository.findSoleOwnedOrganizations(testUserId);

      assertSuccess(result);
      expect(result.value.map((o) => o.id)).toEqual([org]);
    });

    // Everyone permanently and solely owns their own personal organization, and it can
    // never gain a second member — counting them would block every deletion forever.
    it("never names a personal organization", async () => {
      await testApp.personalOrganizationId(testUserId);

      const result = await repository.findSoleOwnedOrganizations(testUserId);

      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    // The owner counting runs as a correlated subquery, so it has to answer per
    // organization. Bound to the wrong row it would return both of these or neither,
    // and every single-organization case above would still pass.
    it("names only the organization this user owns, not another person's", async () => {
      const mine = await testApp.createOrganization();
      const theirs = await testApp.createOrganization();
      const stranger = await testApp.createTestUser({ email: "other-sole-owner@example.com" });
      await testApp.addOrganizationMember(mine, testUserId, "owner");
      await testApp.addOrganizationMember(theirs, stranger, "owner");

      const result = await repository.findSoleOwnedOrganizations(testUserId);

      assertSuccess(result);
      expect(result.value.map((o) => o.id)).toEqual([mine]);
    });

    it("ignores organizations the user only administers or belongs to", async () => {
      const administered = await testApp.createOrganization();
      const joined = await testApp.createOrganization();
      await testApp.addOrganizationMember(administered, testUserId, "admin");
      await testApp.addOrganizationMember(joined, testUserId, "member");

      const result = await repository.findSoleOwnedOrganizations(testUserId);

      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    // `organization_members.role` may carry several comma-separated tokens, and the
    // canonical evaluator accepts the row if any of them grants — so a `member,owner`
    // membership is an ownership here too.
    it("reads a comma-joined 'member,owner' membership as ownership", async () => {
      const org = await testApp.createOrganization();
      await testApp.addOrganizationMember(org, testUserId, "member,owner" as "owner");

      const result = await repository.findSoleOwnedOrganizations(testUserId);

      assertSuccess(result);
      expect(result.value.map((o) => o.id)).toEqual([org]);
    });
  });

  describe("delete", () => {
    it("removes the user's visits", async () => {
      const userToDeleteId = await testApp.createTestUser({});
      const otherUserId = await testApp.createTestUser({});
      const { experiment } = await testApp.createExperiment({
        name: "Opened",
        userId: otherUserId,
        visibility: "public",
      });
      await testApp.addResourceVisit({ userId: userToDeleteId, resourceId: experiment.id });
      await testApp.addResourceVisit({ userId: otherUserId, resourceId: experiment.id });

      const result = await closeAccount(repository, userToDeleteId);

      expect(result.isSuccess()).toBe(true);
      const remaining = await testApp.database.select().from(resourceVisits);
      expect(remaining.map((row) => row.userId)).toEqual([otherUserId]);
    });

    it("removes the user's notifications and their deliveries, and leaves other people's", async () => {
      const userToDeleteId = await testApp.createTestUser({});
      const otherUserId = await testApp.createTestUser({});
      const [notice] = await testApp.database
        .insert(notifications)
        .values({
          recipientId: userToDeleteId,
          type: "email_address_changed",
          params: { previousEmail: "amara@knust.edu.gh", newEmail: "amara@wur.nl" },
        })
        .returning();
      await testApp.database
        .insert(notificationDeliveries)
        .values({ notificationId: notice.id, channel: "email" });
      const [kept] = await testApp.database
        .insert(notifications)
        .values({ recipientId: otherUserId, actorId: userToDeleteId, type: "access_granted" })
        .returning();

      const result = await closeAccount(repository, userToDeleteId);

      expect(result.isSuccess()).toBe(true);
      const remaining = await testApp.database.select().from(notifications);
      expect(remaining.map((row) => row.id)).toEqual([kept.id]);
      expect(await testApp.database.select().from(notificationDeliveries)).toEqual([]);
      expect(JSON.stringify(remaining)).not.toContain("amara@");
    });

    it("should soft-delete a user and scrub PII", async () => {
      // Arrange
      const userToDeleteId = await testApp.createTestUser({
        name: "User to Delete",
        email: "delete@example.com",
      });

      await testApp.database
        .update(users)
        .set({
          termsAcceptedAt: new Date(),
          termsVersion: "master:terms1:en-US:2026-03-01T09:00:00.000Z",
        })
        .where(eq(users.id, userToDeleteId));

      // Act
      const result = await closeAccount(repository, userToDeleteId);

      // Assert result
      expect(result.isSuccess()).toBe(true);

      // Verify user row still exists but PII is scrubbed and deletedAt is set
      const userRows = await testApp.database
        .select()
        .from(users)
        .where(eq(users.id, userToDeleteId));
      expect(userRows.length).toBe(1);
      const userRow = userRows[0];
      expect(userRow.email).not.toBe("delete@example.com"); // Email is anonymized, not null
      expect(userRow.email).toMatch(/^deleted-/); // Starts with deleted- prefix
      expect(userRow.image).toBeNull();
      expect(userRow.termsAcceptedAt).toBeNull();
      expect(userRow.termsVersion).toBeNull();
      expect(userRow.emailVerified).toBe(false); // NOT NULL constraint, defaults to false
      expect(userRow.name).toBe("Deleted User");

      // Verify related PII rows are removed
      const accountRows = await testApp.database
        .select()
        .from(accounts)
        .where(eq(accounts.userId, userToDeleteId));
      expect(accountRows.length).toBe(0);

      const sessionRows = await testApp.database
        .select()
        .from(sessions)
        .where(eq(sessions.userId, userToDeleteId));
      expect(sessionRows.length).toBe(0);

      // Profile should be anonymized, not deleted
      const profs = await testApp.database
        .select()
        .from(profiles)
        .where(eq(profiles.userId, userToDeleteId));
      expect(profs.length).toBe(1);
      const profile = profs[0];
      expect(profile.firstName).toBe("Deleted");
      expect(profile.lastName).toBe("User");
      expect(profile.bio).toBeNull();
      expect(profile.avatarUrl).toBeNull();
      expect(profile.deletedAt).not.toBeNull();

      // Experiment memberships for this user should be deleted
      const memberships = await testApp.database
        .select()
        .from(experimentMembers)
        .where(eq(experimentMembers.userId, userToDeleteId));
      expect(memberships.length).toBe(0);
    });

    it("revokes API keys and passkeys when soft-deleting a user", async () => {
      const userToDeleteId = await testApp.createTestUser({
        name: "Credential Owner",
        email: "credential-owner@example.com",
      });
      await testApp.database.insert(apiKeys).values({
        name: "Automation",
        key: "hashed-api-key",
        referenceId: userToDeleteId,
      });
      await testApp.database.insert(passkeys).values({
        name: "Work laptop",
        publicKey: "public-key",
        userId: userToDeleteId,
        credentialID: faker.string.uuid(),
        deviceType: "singleDevice",
      });

      const result = await closeAccount(repository, userToDeleteId);
      expect(result.isSuccess()).toBe(true);

      const remainingApiKeys = await testApp.database
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.referenceId, userToDeleteId));
      const remainingPasskeys = await testApp.database
        .select()
        .from(passkeys)
        .where(eq(passkeys.userId, userToDeleteId));
      expect(remainingApiKeys).toHaveLength(0);
      expect(remainingPasskeys).toHaveLength(0);
    });

    it("anonymizes the personal organization name so it no longer embeds PII", async () => {
      // Arrange: a user whose personal org name embeds their real name.
      const userToDeleteId = await testApp.createTestUser({
        name: "Jane Secret",
        email: "jane.secret@example.com",
      });
      const orgId = await ensurePersonalOrganization(testApp.database, {
        id: userToDeleteId,
        name: "Jane Secret",
      });
      const [before] = await testApp.database
        .select()
        .from(organizations)
        .where(eq(organizations.id, orgId));
      expect(before.name).toBe("Jane Secret's workspace");

      // Act
      const result = await closeAccount(repository, userToDeleteId);
      expect(result.isSuccess()).toBe(true);

      // Assert: name scrubbed of PII; org (and ownership) intentionally kept.
      const [after] = await testApp.database
        .select()
        .from(organizations)
        .where(eq(organizations.id, orgId));
      expect(after.name).toBe(personalOrgName("Deleted User"));
      expect(after.name).not.toContain("Jane");
      expect(after.name).not.toContain("Secret");

      const members = await testApp.database
        .select()
        .from(organizationMembers)
        .where(eq(organizationMembers.organizationId, orgId));
      expect(members).toHaveLength(1);
      expect(members[0].userId).toBe(userToDeleteId);
    });

    it("clears every grant held by the deleted user", async () => {
      const owner = await testApp.createTestUser({ name: "Owner" });
      const doomed = await testApp.createTestUser({ name: "Doomed" });
      const survivor = await testApp.createTestUser({ name: "Survivor" });
      const grantsForUser = (userId: string) =>
        testApp.database
          .select()
          .from(resourceGrants)
          .where(and(eq(resourceGrants.granteeType, "user"), eq(resourceGrants.granteeId, userId)));

      // A collaborator grant on an experiment...
      const { experiment } = await testApp.createExperiment({
        name: `Exp ${crypto.randomUUID()}`,
        userId: owner,
      });
      await testApp.addExperimentCollaborator(experiment.id, doomed);
      // ...and a direct share on a macro.
      const macro = await testApp.createMacro({ name: "M", createdBy: owner });
      for (const userId of [doomed, survivor]) {
        await testApp.addResourceGrant({
          resourceType: "macro",
          resourceId: macro.id,
          granteeType: "user",
          granteeId: userId,
          role: "viewer",
        });
      }
      expect((await grantsForUser(doomed)).length).toBeGreaterThanOrEqual(2);

      assertSuccess(await closeAccount(repository, doomed));

      expect(await grantsForUser(doomed)).toHaveLength(0);
      // Other users' grants are untouched.
      expect(await grantsForUser(survivor)).toHaveLength(1);
    });

    /**
     * Every organization association goes, the way every grant does. A membership left
     * behind is not dormant: Better Auth's own guards count owner rows out of the
     * table and know nothing of `profiles.deleted_at`, so a closed account keeps
     * voting as a living owner, renders on the roster as "Deleted User", and holds a
     * seat against the membership limit.
     */
    describe("organization associations", () => {
      /** A shared organization the doomed user co-owns, so the sole-owner block passes. */
      async function sharedOrganization(doomed: string) {
        const coOwner = await testApp.createTestUser({ name: "Co Owner" });
        const organizationId = await testApp.createOrganization();
        await testApp.addOrganizationMember(organizationId, coOwner, "owner");
        await testApp.addOrganizationMember(organizationId, doomed, "owner");
        return { organizationId, coOwner };
      }

      const membersOf = (organizationId: string) =>
        testApp.database
          .select({ userId: organizationMembers.userId })
          .from(organizationMembers)
          .where(eq(organizationMembers.organizationId, organizationId));

      it("removes the deleted user from every shared organization's roster", async () => {
        const doomed = await testApp.createTestUser({ name: "Doomed" });
        const { organizationId, coOwner } = await sharedOrganization(doomed);

        assertSuccess(await closeAccount(repository, doomed));

        // The co-owner's own membership is untouched — this sweeps one account's
        // associations, not the organization.
        expect(await membersOf(organizationId)).toEqual([{ userId: coOwner }]);
      });

      it("leaves no owner row Better Auth would count as living", async () => {
        const doomed = await testApp.createTestUser({ name: "Doomed" });
        const { organizationId, coOwner } = await sharedOrganization(doomed);

        assertSuccess(await closeAccount(repository, doomed));

        // The count Better Auth's last-owner guards actually run: raw rows spelling
        // `owner`, with no reference to the profile that marks an account closed. A
        // ghost here lets the remaining real owner leave and empty the organization.
        const owners = await testApp.database
          .select({ userId: organizationMembers.userId })
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, organizationId),
              eq(organizationMembers.role, "owner"),
            ),
          );
        expect(owners).toEqual([{ userId: coOwner }]);
      });

      it("keeps the personal-workspace membership, which has no second owner to fall back on", async () => {
        const doomed = await testApp.createTestUser({ name: "Doomed" });
        const personalId = await testApp.personalOrganizationId(doomed);

        assertSuccess(await closeAccount(repository, doomed));

        // The personal organization survives the soft-delete by design and still owns
        // whatever it owned, so stripping its only owner would strand all of it.
        expect(await membersOf(personalId)).toEqual([{ userId: doomed }]);
      });

      it("gives up every team membership", async () => {
        const doomed = await testApp.createTestUser({ name: "Doomed" });
        const survivor = await testApp.createTestUser({ name: "Survivor" });
        const { organizationId } = await sharedOrganization(doomed);
        const teamId = await testApp.createTeam(organizationId);
        await testApp.addTeamMember(teamId, doomed);
        await testApp.addTeamMember(teamId, survivor);

        assertSuccess(await closeAccount(repository, doomed));

        expect(
          await testApp.database
            .select({ userId: teamMembers.userId })
            .from(teamMembers)
            .where(eq(teamMembers.teamId, teamId)),
        ).toEqual([{ userId: survivor }]);
      });

      it("has no personal-workspace team to carve out", async () => {
        const doomed = await testApp.createTestUser({ name: "Doomed" });
        const personalId = await testApp.personalOrganizationId(doomed);

        // Asserted rather than assumed, because the team sweep above has no personal
        // carve-out: the plugin refuses team creation in a personal workspace and
        // Better Auth's `defaultTeam` is off, so there is never one to lose.
        expect(
          await testApp.database
            .select({ id: teams.id })
            .from(teams)
            .where(eq(teams.organizationId, personalId)),
        ).toEqual([]);
      });

      it("withdraws a pending join request and keeps the decided ones", async () => {
        const doomed = await testApp.createTestUser({ name: "Doomed" });
        const pendingOrg = await testApp.createOrganization();
        const rejectedOrg = await testApp.createOrganization();
        await testApp.addOrganizationJoinRequest(pendingOrg, doomed);
        await testApp.addOrganizationJoinRequest(rejectedOrg, doomed, { status: "rejected" });

        assertSuccess(await closeAccount(repository, doomed));

        // A decided request is history and reads correctly against a closed account;
        // a pending one is a queue item nobody can act on any more.
        expect(
          await testApp.database
            .select({ organizationId: organizationJoinRequests.organizationId })
            .from(organizationJoinRequests)
            .where(eq(organizationJoinRequests.userId, doomed)),
        ).toEqual([{ organizationId: rejectedOrg }]);
      });

      it("cancels a pending invitation to the address it is about to scrub", async () => {
        const inviter = await testApp.createTestUser({ name: "Inviter" });
        const doomedEmail = `doomed-${crypto.randomUUID()}@example.com`;
        const doomed = await testApp.createTestUser({ name: "Doomed", email: doomedEmail });
        const organizationId = await testApp.createOrganization();
        const other = `someone-${crypto.randomUUID()}@example.com`;
        await testApp.addOrganizationInvitation({
          organizationId,
          email: doomedEmail,
          inviterId: inviter,
        });
        await testApp.addOrganizationInvitation({
          organizationId,
          email: other,
          inviterId: inviter,
        });

        assertSuccess(await closeAccount(repository, doomed));

        // The address becomes `deleted-<id>@example.com` two steps later, so a
        // surviving invitation is a slot held against `invitationLimit` for a mailbox
        // that can never claim it. Everyone else's invitations stay.
        expect(
          await testApp.database
            .select({ email: organizationInvitations.email })
            .from(organizationInvitations)
            .where(eq(organizationInvitations.organizationId, organizationId)),
        ).toEqual([{ email: other }]);
      });

      it("keeps an invitation the user already decided on", async () => {
        const inviter = await testApp.createTestUser({ name: "Inviter" });
        const doomedEmail = `doomed-${crypto.randomUUID()}@example.com`;
        const doomed = await testApp.createTestUser({ name: "Doomed", email: doomedEmail });
        const organizationId = await testApp.createOrganization();
        await testApp.addOrganizationInvitation({
          organizationId,
          email: doomedEmail,
          inviterId: inviter,
          status: "accepted",
        });

        assertSuccess(await closeAccount(repository, doomed));

        expect(
          await testApp.database
            .select({ status: organizationInvitations.status })
            .from(organizationInvitations)
            .where(eq(organizationInvitations.organizationId, organizationId)),
        ).toEqual([{ status: "accepted" }]);
      });

      it("still refuses the deletion outright when the user is an organization's only owner", async () => {
        const doomed = await testApp.createTestUser({ name: "Doomed" });
        const organizationId = await testApp.createOrganization();
        await testApp.addOrganizationMember(organizationId, doomed, "owner");

        // The sweep is only safe because this refusal comes first: it is what
        // guarantees every organization it strips a membership from keeps another
        // living owner.
        assertFailure(await closeAccount(repository, doomed));
        expect(await membersOf(organizationId)).toEqual([{ userId: doomed }]);
      });
    });

    it("leaves the deleted user without access through can()", async () => {
      const owner = await testApp.createTestUser({ name: "Owner" });
      const doomed = await testApp.createTestUser({ name: "Doomed" });
      const privateMacro = await testApp.createMacro({
        name: "Private M",
        createdBy: owner,
        visibility: "private",
      });
      await testApp.addResourceGrant({
        resourceType: "macro",
        resourceId: privateMacro.id,
        granteeType: "user",
        granteeId: doomed,
        role: "admin",
      });

      const authz = testApp.module.get(AuthorizationService);
      const canRead = () =>
        authz
          .can(doomed, { resourceType: "macro", resourceId: privateMacro.id, action: "read" })
          .then((d) => d.allow);
      expect(await canRead()).toBe(true);

      assertSuccess(await closeAccount(repository, doomed));

      expect(await canRead()).toBe(false);
    });
  });

  it("keeps the first publication and timestamp when a second registration reaches the account lock", async () => {
    const id = await testApp.createTestUser({ registered: false, createProfile: false });
    const read = async () => {
      const [row] = await testApp.database
        .select({
          termsVersion: users.termsVersion,
          termsAcceptedAt: users.termsAcceptedAt,
        })
        .from(users)
        .where(eq(users.id, id));
      return row;
    };
    const first = "master:terms1:en-US:2026-03-01T09:00:00.000Z";
    assertSuccess(await repository.transaction((tx) => repository.register(tx, id, first)));
    const original = await read();
    expect(original.termsVersion).toBe(first);
    expect(original.termsAcceptedAt).toBeInstanceOf(Date);
    assertSuccess(
      await repository.transaction((tx) =>
        repository.register(tx, id, "master:terms1:nl-NL:2026-04-02T09:00:00.000Z"),
      ),
    );
    expect(await read()).toEqual(original);
  });

  it("fails registration when the account no longer exists", async () => {
    const result = await repository.transaction((tx) =>
      repository.register(
        tx,
        "00000000-0000-0000-0000-000000000000",
        "master:terms1:en-US:2026-03-01T09:00:00.000Z",
      ),
    );
    assertFailure(result);
    expect(result.error.code).toBe("NOT_FOUND");
  });

  describe("createOrUpdateUserProfile", () => {
    it("should create a new user profile", async () => {
      // A user with no profile yet, so this exercises the create branch.
      const newUserId = await testApp.createTestUser({ createProfile: false });
      const dto = {
        firstName: "Alice",
        lastName: "Smith",
      };

      const result = await saveProfile(repository, newUserId, dto);

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toMatchObject({
        firstName: dto.firstName,
        lastName: dto.lastName,
      });

      // Check profile was created
      const profs = await testApp.database
        .select()
        .from(profiles)
        .where(eq(profiles.userId, newUserId));
      expect(profs.length).toBe(1);
      expect(profs[0].firstName).toBe(dto.firstName);

      // Creating the profile names the user's personal org from first + last
      // and makes them its owner.
      const [org] = await testApp.database
        .select()
        .from(organizations)
        .where(eq(organizations.slug, personalOrgSlug(newUserId)));
      expect(org.name).toBe("Alice Smith's workspace");

      const members = await testApp.database
        .select()
        .from(organizationMembers)
        .where(eq(organizationMembers.organizationId, org.id));
      expect(members).toHaveLength(1);
      expect(members[0].role).toBe("owner");
    });

    it("should update an existing user profile", async () => {
      // First, create a profile
      const initialDto = {
        firstName: "Bob",
        lastName: "Jones",
      };
      await saveProfile(repository, testUserId, initialDto);

      // Now, update the profile
      const updateDto = {
        firstName: "Robert",
        lastName: "Jones",
      };
      const result = await saveProfile(repository, testUserId, updateDto);

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value.firstName).toBe("Robert");

      // Check profile was updated
      const profs = await testApp.database
        .select()
        .from(profiles)
        .where(eq(profiles.userId, testUserId));
      expect(profs.length).toBe(1);
      expect(profs[0].firstName).toBe("Robert");

      // Cleanup
    });

    it("should create a user profile without optional fields", async () => {
      const dto = {
        firstName: "Charlie",
        lastName: "Brown",
      };

      const result = await saveProfile(repository, testUserId, dto);

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toMatchObject({
        firstName: dto.firstName,
        lastName: dto.lastName,
      });

      // Check profile was created
      const profs = await testApp.database
        .select()
        .from(profiles)
        .where(eq(profiles.userId, testUserId));
      expect(profs.length).toBe(1);
      expect(profs[0].firstName).toBe(dto.firstName);
    });

    it("should create a user profile with bio", async () => {
      const dto = {
        firstName: "John",
        lastName: "Smith",
        bio: "Software engineer with 10 years of experience.",
      };

      const result = await saveProfile(repository, testUserId, dto);

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toMatchObject({
        firstName: dto.firstName,
        lastName: dto.lastName,
        bio: dto.bio,
      });

      // Check profile was created with bio
      const profs = await testApp.database
        .select()
        .from(profiles)
        .where(eq(profiles.userId, testUserId));
      expect(profs.length).toBe(1);
      expect(profs[0].bio).toBe(dto.bio);
    });
  });

  describe("profile fields", () => {
    const name = { firstName: "Amara", lastName: "Okafor" };
    const fields = {
      position: "Lab manager",
      affiliation: "Kwame Nkrumah University of Science and Technology",
      country: "GH",
      links: [
        { label: "Lab", url: "https://knust.edu.gh/x" },
        { label: "Scholar", url: "https://scholar.example.org/amara" },
      ],
      researchInterests: ["cowpea", "drought"],
    };
    const empty = {
      position: null,
      affiliation: null,
      country: null,
      links: [],
      researchInterests: [],
    };

    // A list saved to an existing profile goes with the list it started from; the harness's
    // profile starts with empty lists.
    const fromEmpty = { expectedResearchInterests: [], expectedLinks: [] };
    const fromFilled = {
      expectedResearchInterests: fields.researchInterests,
      expectedLinks: fields.links,
    };

    const readRow = async (userId: string) => {
      const [row] = await testApp.database
        .select()
        .from(profiles)
        .where(eq(profiles.userId, userId));
      return row;
    };

    it("starts empty", async () => {
      expect(await readRow(testUserId)).toMatchObject(empty);
    });

    it("writes all five on the insert branch", async () => {
      const newUserId = await testApp.createTestUser({ createProfile: false });

      assertSuccess(await saveProfile(repository, newUserId, { ...name, ...fields }));

      expect(await readRow(newUserId)).toMatchObject(fields);
    });

    it("leaves the other four when one is saved", async () => {
      assertSuccess(
        await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
      );

      assertSuccess(
        await saveProfile(repository, testUserId, { ...name, affiliation: "University of Ghana" }),
      );

      expect(await readRow(testUserId)).toMatchObject({
        ...fields,
        affiliation: "University of Ghana",
      });
    });

    it("leaves the stored name when a save carries no name", async () => {
      assertSuccess(
        await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
      );

      assertSuccess(await saveProfile(repository, testUserId, { country: "NL" }));

      expect(await readRow(testUserId)).toMatchObject({ ...name, ...fields, country: "NL" });
    });

    it("refuses a save for a deleted account and leaves the scrubbed profile as it was", async () => {
      assertSuccess(
        await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
      );
      assertSuccess(await closeAccount(repository, testUserId));
      const scrubbed = await readRow(testUserId);

      const result = await saveProfile(repository, testUserId, {
        ...name,
        ...fields,
        ...fromFilled,
      });

      assertFailure(result);
      expect(result.error.code).toBe("NOT_FOUND");
      expect(await readRow(testUserId)).toEqual(scrubbed);
      expect(scrubbed).toMatchObject({
        firstName: "Deleted",
        lastName: "User",
        bio: null,
        ...empty,
      });
    });

    describe("a list saved with the list its edit started from", () => {
      const other = [{ label: "Group", url: "https://group.example.org" }];

      it.each<[string, CreateUserProfileDto]>([
        [
          "researchInterests",
          {
            researchInterests: ["cowpea", "sorghum"],
            expectedResearchInterests: ["drought", "cowpea"],
          },
        ],
        [
          "links",
          {
            links: other,
            expectedLinks: [{ label: "Scholar", url: "https://scholar.example.org" }],
          },
        ],
      ])(
        "refuses %s with a conflict and writes nothing when the stored list differs",
        async (_, body) => {
          assertSuccess(
            await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
          );
          const before = await readRow(testUserId);

          const result = await saveProfile(repository, testUserId, { ...body, position: "PI" });

          assertFailure(result);
          expect(result.error.code).toBe("CONFLICT");
          expect(await readRow(testUserId)).toEqual(before);
        },
      );

      it.each<[string, CreateUserProfileDto]>([
        ["researchInterests", { researchInterests: ["cowpea", "sorghum"] }],
        ["links", { links: other }],
      ])(
        "refuses %s on an existing profile without the list it started from, and writes nothing",
        async (_, body) => {
          assertSuccess(
            await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
          );
          const before = await readRow(testUserId);

          const result = await saveProfile(repository, testUserId, { ...body, position: "PI" });

          assertFailure(result);
          expect(result.error.code).toBe("BAD_REQUEST");
          expect(await readRow(testUserId)).toEqual(before);
        },
      );

      it.each<[string, CreateUserProfileDto]>([
        ["interest", { researchInterests: ["cowpea"], expectedResearchInterests: [] }],
        ["link", { links: other, expectedLinks: [] }],
      ])("accepts the first %s onto the empty list a profile starts with", async (_, body) => {
        assertSuccess(await saveProfile(repository, testUserId, name));

        assertSuccess(await saveProfile(repository, testUserId, body));

        const { expectedResearchInterests: _interests, expectedLinks: _links, ...saved } = body;
        expect(await readRow(testUserId)).toMatchObject(saved);
      });

      it("writes both lists when each still matches what its edit started from", async () => {
        assertSuccess(
          await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
        );

        assertSuccess(
          await saveProfile(repository, testUserId, {
            researchInterests: [...fields.researchInterests, "sorghum"],
            expectedResearchInterests: fields.researchInterests,
            links: other,
            expectedLinks: fields.links,
          }),
        );

        expect(await readRow(testUserId)).toMatchObject({
          researchInterests: [...fields.researchInterests, "sorghum"],
          links: other,
        });
      });

      it("compares values that need quoting as the stored list", async () => {
        const awkward = ['say "hi"', "a, b", "{braced}", "back\\slash", "naïve"];
        assertSuccess(
          await saveProfile(repository, testUserId, {
            ...name,
            ...fromEmpty,
            researchInterests: awkward,
            links: [{ label: 'Lab "A"', url: "https://lab.example.org/?a=1&b={2}" }],
          }),
        );

        assertSuccess(
          await saveProfile(repository, testUserId, {
            researchInterests: ["cowpea"],
            expectedResearchInterests: awkward,
            links: other,
            expectedLinks: [{ label: 'Lab "A"', url: "https://lab.example.org/?a=1&b={2}" }],
          }),
        );
      });

      it("counts a reorder elsewhere as a change", async () => {
        assertSuccess(
          await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
        );
        assertSuccess(
          await saveProfile(repository, testUserId, {
            researchInterests: [...fields.researchInterests].reverse(),
            expectedResearchInterests: fields.researchInterests,
          }),
        );

        const result = await saveProfile(repository, testUserId, {
          researchInterests: [...fields.researchInterests, "sorghum"],
          expectedResearchInterests: fields.researchInterests,
        });

        assertFailure(result);
        expect(result.error.code).toBe("CONFLICT");
        expect((await readRow(testUserId)).researchInterests).toEqual(
          [...fields.researchInterests].reverse(),
        );
      });

      it("ignores an expected list sent without its list", async () => {
        assertSuccess(
          await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
        );

        assertSuccess(
          await saveProfile(repository, testUserId, {
            position: "PI",
            expectedResearchInterests: ["nothing like the stored list"],
            expectedLinks: [],
          }),
        );

        expect(await readRow(testUserId)).toMatchObject({ ...fields, position: "PI" });
      });

      it("still answers a deleted account as not found", async () => {
        assertSuccess(
          await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
        );
        assertSuccess(await closeAccount(repository, testUserId));

        const result = await saveProfile(repository, testUserId, {
          researchInterests: ["cowpea"],
          expectedResearchInterests: fields.researchInterests,
        });

        assertFailure(result);
        expect(result.error.code).toBe("NOT_FOUND");
      });

      it("lets exactly one of two saves from the same list through", async () => {
        const backendPidOf = async (db: DatabaseInstance) => {
          const [{ pid }] = await db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
          return Number(pid);
        };
        const waitUntilBlocked = async (pid: number) => {
          for (let attempt = 0; attempt < 100; attempt++) {
            const [{ waiting }] = await testApp.database.execute<{ waiting: number }>(
              sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                  WHERE pid = ${pid} AND wait_event_type = 'Lock'`,
            );
            if (Number(waiting) > 0) return;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw new Error(`backend ${pid} never blocked on the profile row`);
        };
        assertSuccess(
          await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
        );
        const first = createSecondaryDatabase();
        const second = createSecondaryDatabase();
        try {
          let release!: () => void;
          let saved!: () => void;
          const released = new Promise<void>((resolve) => {
            release = resolve;
          });
          const held = new Promise<void>((resolve) => {
            saved = resolve;
          });
          const from = { expectedResearchInterests: fields.researchInterests };
          const holding = first.database.transaction(async (tx) => {
            await repository.createOrUpdateUserProfile(tx, testUserId, {
              researchInterests: [...fields.researchInterests, "sorghum"],
              ...from,
            });
            saved();
            await released;
          });
          await held;

          const secondPid = await backendPidOf(second.database);
          const racing = second.database
            .transaction((tx) =>
              repository.createOrUpdateUserProfile(tx, testUserId, {
                researchInterests: [...fields.researchInterests, "millet"],
                ...from,
              }),
            )
            .then(
              () => "saved",
              (error: { code?: string }) => error.code,
            );
          // The second save waits on the first one's row lock, then finds the list changed.
          await waitUntilBlocked(secondPid);
          release();
          await holding;

          expect(await racing).toBe("CONFLICT");
          expect((await readRow(testUserId)).researchInterests).toEqual([
            ...fields.researchInterests,
            "sorghum",
          ]);
        } finally {
          await Promise.all([first.close(), second.close()]);
        }
      });
    });

    it("refuses to create a profile without both names and inserts nothing", async () => {
      const newUserId = await testApp.createTestUser({ createProfile: false });

      const result = await saveProfile(repository, newUserId, { firstName: "Amara" });

      assertFailure(result);
      expect(result.error.code).toBe("BAD_REQUEST");
      expect(await readRow(newUserId)).toBeUndefined();
    });

    it("leaves all five, the bio and the avatar when none of them is sent", async () => {
      assertSuccess(
        await saveProfile(repository, testUserId, {
          ...name,
          ...fields,
          ...fromEmpty,
          bio: "Plant physiologist",
          avatarUrl: "https://example.com/a.png",
        }),
      );

      assertSuccess(
        await saveProfile(repository, testUserId, { firstName: "Ama", lastName: "Oka" }),
      );

      expect(await readRow(testUserId)).toMatchObject({
        ...fields,
        firstName: "Ama",
        bio: "Plant physiologist",
        avatarUrl: "https://example.com/a.png",
      });
    });

    it("clears with null and empty lists", async () => {
      assertSuccess(
        await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
      );

      assertSuccess(
        await saveProfile(repository, testUserId, { ...name, ...empty, ...fromFilled }),
      );

      expect(await readRow(testUserId)).toMatchObject(empty);
    });

    it("are read back by findUserProfile", async () => {
      assertSuccess(
        await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
      );

      const result = await repository.findUserProfile(testUserId);

      assertSuccess(result);
      expect(result.value).toMatchObject(fields);
    });

    it("read as nulls and empty lists while the profile is deactivated, and stay stored", async () => {
      assertSuccess(
        await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
      );
      assertSuccess(await saveProfile(repository, testUserId, { ...name, activated: false }));

      const result = await repository.findUserProfile(testUserId);

      assertSuccess(result);
      expect(result.value).toMatchObject({ firstName: "Unknown", ...empty });
      expect(await readRow(testUserId)).toMatchObject(fields);
    });

    it("are cleared when the account is deleted", async () => {
      assertSuccess(
        await saveProfile(repository, testUserId, { ...name, ...fields, ...fromEmpty }),
      );

      assertSuccess(await closeAccount(repository, testUserId));

      expect(await readRow(testUserId)).toMatchObject({ firstName: "Deleted", ...empty });
    });
  });

  describe("findUsersByIds", () => {
    let testUser1Id: string;
    let testUser2Id: string;
    let testUser3Id: string;

    beforeEach(async () => {
      // Create additional test users
      testUser1Id = await testApp.createTestUser({
        email: "finduser1@example.com",
        name: "Find User 1",
        image: null,
      });
      testUser2Id = await testApp.createTestUser({
        email: "finduser2@example.com",
        name: "Find User 2",
        image: null,
      });
      testUser3Id = await testApp.createTestUser({
        email: "finduser3@example.com",
        name: "Find User 3",
        image: "https://example.com/avatar3.jpg",
        createProfile: false, // Don't create profile for this user
      });

      // Create profiles for users 1 and 2, but not 3
      await saveProfile(repository, testUser1Id, {
        firstName: "Find",
        lastName: "User1",
        bio: "Test bio 1",
        activated: true,
      });
      await saveProfile(repository, testUser2Id, {
        firstName: "Find",
        lastName: "User2",
        bio: "Test bio 2",
        activated: true,
      });
    });

    it("should return user metadata for valid user IDs", async () => {
      // Act
      const result = await repository.findUsersByIds([testUser1Id, testUser2Id]);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toHaveLength(2);

      // Check first user
      const user1 = result.value.find((u) => u.userId === testUser1Id);
      expect(user1).toBeDefined();
      expect(user1).toMatchObject({
        userId: testUser1Id,
        firstName: "Find",
        lastName: "User1",
        avatarUrl: null,
      });

      // Check second user
      const user2 = result.value.find((u) => u.userId === testUser2Id);
      expect(user2).toBeDefined();
      expect(user2).toMatchObject({
        userId: testUser2Id,
        firstName: "Find",
        lastName: "User2",
        avatarUrl: null,
      });
    });

    it("should return empty array for empty user IDs array", async () => {
      // Act
      const result = await repository.findUsersByIds([]);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    it("should exclude users without profiles (inner join)", async () => {
      // Act - include user without profile
      const result = await repository.findUsersByIds([testUser3Id]);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toHaveLength(0); // User without profile is excluded by inner join
    });

    it("should only return users with profiles (inner join)", async () => {
      // Act - request both user with profile and user without profile
      const result = await repository.findUsersByIds([testUser1Id, testUser3Id]);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toHaveLength(1); // Only user with profile is returned

      // User with profile
      const userWithProfile = result.value.find((u) => u.userId === testUser1Id);
      expect(userWithProfile).toMatchObject({
        userId: testUser1Id,
        firstName: "Find",
        lastName: "User1",
        avatarUrl: null,
      });

      // User without profile should not be included
      const userWithoutProfile = result.value.find((u) => u.userId === testUser3Id);
      expect(userWithoutProfile).toBeUndefined();
    });

    it("should return partial results for mix of valid and invalid user IDs", async () => {
      const invalidUserId = faker.string.uuid();

      // Act
      const result = await repository.findUsersByIds([testUser1Id, invalidUserId, testUser2Id]);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toHaveLength(2); // Only valid users with profiles returned

      const userIds = result.value.map((u) => u.userId);
      expect(userIds).toContain(testUser1Id);
      expect(userIds).toContain(testUser2Id);
      expect(userIds).not.toContain(invalidUserId);
    });

    it("should return empty array for all invalid user IDs", async () => {
      const invalidUserIds = [faker.string.uuid(), faker.string.uuid()];

      // Act
      const result = await repository.findUsersByIds(invalidUserIds);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toEqual([]);
    });

    it("should ignore malformed (non-uuid) user IDs without erroring", async () => {
      // A non-uuid id would otherwise raise a Postgres uuid cast error and fail
      // the whole batch.
      const result = await repository.findUsersByIds([testUser1Id, "dev-user"]);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toHaveLength(1);
      expect(result.value[0]?.userId).toBe(testUser1Id);
    });

    it("should handle duplicate user IDs", async () => {
      // Act - pass duplicate user IDs
      const result = await repository.findUsersByIds([testUser1Id, testUser1Id, testUser2Id]);

      // Assert - should return each user only once
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toHaveLength(2);

      const userIds = result.value.map((u) => u.userId);
      expect(userIds.filter((id) => id === testUser1Id)).toHaveLength(1);
      expect(userIds.filter((id) => id === testUser2Id)).toHaveLength(1);
    });

    it("masks a deactivated user's name and avatar, as every other profile read does", async () => {
      const inactiveId = await testApp.createTestUser({
        email: "finduser-inactive@example.com",
        name: "Ghosty Inactive",
        image: "https://example.com/ghosty.jpg",
        activated: false,
      });

      const result = await repository.findUsersByIds([inactiveId]);

      assertSuccess(result);
      expect(result.value).toEqual([
        { userId: inactiveId, firstName: "Unknown", lastName: "User", avatarUrl: null },
      ]);
    });
  });

  describe("findWhatsNewLastSeen", () => {
    it("should return null when the user has never opened the What's new panel", async () => {
      // Act
      const result = await repository.findWhatsNewLastSeen(testUserId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBeNull();
    });

    it("should return the stored timestamp when the user has opened the panel before", async () => {
      // Arrange: stamp a last-seen timestamp directly in the database
      const lastSeenAt = new Date("2026-01-15T10:30:00.000Z");
      await testApp.database
        .update(profiles)
        .set({ whatsNewLastSeenAt: lastSeenAt })
        .where(eq(profiles.userId, testUserId));

      // Act
      const result = await repository.findWhatsNewLastSeen(testUserId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBeInstanceOf(Date);
      expect(result.value?.getTime()).toBe(lastSeenAt.getTime());
    });

    it("should return null when the user has no profile row", async () => {
      // Arrange
      const userWithoutProfileId = await testApp.createTestUser({
        createProfile: false,
      });

      // Act
      const result = await repository.findWhatsNewLastSeen(userWithoutProfileId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });

  describe("markWhatsNewSeen", () => {
    it("should stamp the last-seen timestamp and return it", async () => {
      // Act
      const result = await repository.markWhatsNewSeen(testUserId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBeInstanceOf(Date);

      // Verify the timestamp was persisted in the database
      const profs = await testApp.database
        .select()
        .from(profiles)
        .where(eq(profiles.userId, testUserId));
      expect(profs.length).toBe(1);
      expect(profs[0].whatsNewLastSeenAt).not.toBeNull();
      expect(profs[0].whatsNewLastSeenAt?.getTime()).toBe(result.value?.getTime());
    });

    it("should overwrite an existing last-seen timestamp with a newer one", async () => {
      // Arrange: stamp an old last-seen timestamp directly in the database
      const previousSeenAt = new Date("2020-01-01T00:00:00.000Z");
      await testApp.database
        .update(profiles)
        .set({ whatsNewLastSeenAt: previousSeenAt })
        .where(eq(profiles.userId, testUserId));

      // Act
      const result = await repository.markWhatsNewSeen(testUserId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBeInstanceOf(Date);
      expect(result.value?.getTime()).toBeGreaterThan(previousSeenAt.getTime());
    });

    it("should return null when the user has no profile row", async () => {
      // Arrange
      const userWithoutProfileId = await testApp.createTestUser({
        createProfile: false,
      });

      // Act
      const result = await repository.markWhatsNewSeen(userWithoutProfileId);

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toBeNull();
    });
  });

  /**
   * The sole-admin blocker in `DeleteUserUseCase` runs *outside* the deletion
   * transaction, so on its own it is raceable: the last two admins of an experiment
   * deleting concurrently would both observe a second admin and both commit, leaving
   * the experiment unstaffed. `delete` re-checks inside its transaction under the
   * same `SELECT … FOR UPDATE` the sharing guard uses.
   *
   * Verified to have teeth: removing the in-transaction guard makes three of the
   * four cases below fail, the race included.
   */
  describe("delete re-checks the sole-admin invariant inside its transaction", () => {
    const staffingGrantCount = async (
      resourceId: string,
      resourceType: "experiment" | "macro" | "protocol" | "workbook" = "experiment",
    ) => {
      const rows = await testApp.database
        .select({ id: resourceGrants.id })
        .from(resourceGrants)
        .where(
          and(
            eq(resourceGrants.resourceType, resourceType),
            eq(resourceGrants.resourceId, resourceId),
            eq(resourceGrants.granteeType, "user"),
            inArray(resourceGrants.role, ["owner", "admin"]),
          ),
        );
      return rows.length;
    };

    /** Whether the account survived the attempt untouched. */
    const isStillLive = async (userId: string) => {
      const [row] = await testApp.database
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, userId));
      return row.name !== "Deleted User";
    };

    // Prong (a): the user is the sole living owner of the org that owns the
    // resource, and nobody else holds a full-control grant on it.
    it("refuses a deletion that would leave an experiment with no answerable owner", async () => {
      const soleOwner = await testApp.createTestUser({ email: "solo-n2@example.com" });
      await testApp.createExperiment({ name: "Solo Owner N2", userId: soleOwner });

      // The pre-flight blocker is bypassed here on purpose — this asserts the
      // in-transaction guard is itself sufficient.
      const result = await closeAccount(repository, soleOwner);

      assertFailure(result);
      expect(result.error.message).toContain("only admin");
      // Nothing was applied: the whole transaction rolled back.
      expect(await isStillLive(soleOwner)).toBe(true);
    });

    // The re-check spans every staffed type — its query reads `ALL_STAFFED_RESOURCES`,
    // built from a total map — so a sole-owned macro is as unclearable a blocker as a
    // sole-owned experiment. These three stand in for the set: devices and device groups
    // reach the same predicate and are not exercised here.
    it.each(["macro", "protocol", "workbook"] as const)(
      "refuses a deletion that would leave a %s with no answerable owner",
      async (resourceType) => {
        const soleOwner = await testApp.createTestUser({
          email: `solo-${resourceType}-n2@example.com`,
        });
        await createAuthoredResource(resourceType, soleOwner);

        const result = await closeAccount(repository, soleOwner);

        assertFailure(result);
        expect(result.error.message).toContain("only admin");
        expect(await isStillLive(soleOwner)).toBe(true);
      },
    );

    // Prong (b): the husk chain. Handing admin off lets the owner leave, but it
    // makes the recipient answerable in turn — so their own deletion is refused
    // until they pass it on. Without this the chain would break and the resource
    // would end up with nobody at all.
    it("blocks the transferee's own deletion once the owner is gone", async () => {
      const originalOwner = await testApp.createTestUser({ email: "handing-off@example.com" });
      const { experiment } = await testApp.createExperiment({
        name: "Hand-off Chain",
        userId: originalOwner,
      });
      const transferee = await testApp.createTestUser({ email: "transferee@example.com" });
      await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: experiment.id,
        granteeType: "user",
        granteeId: transferee,
        role: "admin",
      });

      // The owner may go: somebody else holds full control now.
      assertSuccess(await closeAccount(repository, originalOwner));

      // ...which leaves the org a husk, so the transferee is now the only person
      // in full control and is blocked in exactly the same way.
      const result = await closeAccount(repository, transferee);
      assertFailure(result);
      expect(result.error.message).toContain("only admin");
      expect(await isStillLive(transferee)).toBe(true);
      expect(await staffingGrantCount(experiment.id)).toBe(1);
    });

    it("lets the transferee go once they have handed on in turn", async () => {
      const originalOwner = await testApp.createTestUser({ email: "handing-off-2@example.com" });
      const { experiment } = await testApp.createExperiment({
        name: "Hand-off Chain 2",
        userId: originalOwner,
      });
      const transferee = await testApp.createTestUser({ email: "transferee-2@example.com" });
      const successor = await testApp.createTestUser({ email: "successor-2@example.com" });
      for (const granteeId of [transferee, successor]) {
        await testApp.addResourceGrant({
          resourceType: "experiment",
          resourceId: experiment.id,
          granteeType: "user",
          granteeId,
          role: "admin",
        });
      }

      assertSuccess(await closeAccount(repository, originalOwner));
      assertSuccess(await closeAccount(repository, transferee));

      // The successor is what the experiment is left with — never nobody.
      expect(await staffingGrantCount(experiment.id)).toBe(1);
    });

    it("allows a deletion while another activated admin remains", async () => {
      const leaving = await testApp.createTestUser({ email: "leaving-n2@example.com" });
      const { experiment } = await testApp.createExperiment({
        name: "Co-admin N2",
        userId: leaving,
      });
      const coAdmin = await testApp.createTestUser({ email: "co-admin-n2@example.com" });
      await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: experiment.id,
        granteeType: "user",
        granteeId: coAdmin,
        role: "admin",
      });

      assertSuccess(await closeAccount(repository, leaving));

      // The remaining admin keeps the experiment staffed.
      expect(await staffingGrantCount(experiment.id)).toBe(1);
    });

    it("refuses when the only other admin is deactivated", async () => {
      const activeAdmin = await testApp.createTestUser({ email: "active-n2@example.com" });
      const { experiment } = await testApp.createExperiment({
        name: "Deactivated Co-admin N2",
        userId: activeAdmin,
      });
      const deactivated = await testApp.createTestUser({
        email: "deactivated-n2@example.com",
        activated: false,
      });
      await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: experiment.id,
        granteeType: "user",
        granteeId: deactivated,
        role: "admin",
      });

      // Same rule as the pre-flight check: an admin who stepped away is not cover.
      const result = await closeAccount(repository, activeAdmin);

      assertFailure(result);
      expect(result.error.message).toContain("only admin");
    });

    it("refuses when the only other admin's account is already closed", async () => {
      const activeAdmin = await testApp.createTestUser({ email: "active-n3@example.com" });
      const { experiment } = await testApp.createExperiment({
        name: "Closed Co-admin N3",
        userId: activeAdmin,
      });
      const closed = await testApp.createTestUser({
        email: "closed-n3@example.com",
        deletedAt: new Date(),
      });
      await testApp.addResourceGrant({
        resourceType: "experiment",
        resourceId: experiment.id,
        granteeType: "user",
        granteeId: closed,
        role: "admin",
      });

      const result = await closeAccount(repository, activeAdmin);

      assertFailure(result);
      expect(result.error.message).toContain("only admin");
    });

    // The organization blocker, enforced in the same transaction. It fires on the
    // organization itself, so an empty one refuses just as an inhabited one does —
    // there is no resource here for the per-resource prongs to catch.
    it("refuses the sole owner of a shared organization that owns nothing", async () => {
      const soleOwner = await testApp.createTestUser({ email: "sole-org-owner@example.com" });
      const org = await testApp.createOrganization();
      await testApp.addOrganizationMember(org, soleOwner, "owner");

      const result = await closeAccount(repository, soleOwner);

      assertFailure(result);
      expect(result.error.message).toContain("only owner of one or more organizations");
      expect(await isStillLive(soleOwner)).toBe(true);
    });

    // The gap this blocker closes: a grantee's admin rights on the resource used to
    // let the organization's last owner walk away, leaving the organization itself
    // with nobody who could ever hand out the owner role again.
    it("refuses the sole owner even when a grantee administers what the organization owns", async () => {
      const soleOwner = await testApp.createTestUser({ email: "husk-maker@example.com" });
      const org = await testApp.createOrganization();
      await testApp.addOrganizationMember(org, soleOwner, "owner");
      const { experiment } = await testApp.createExperiment({
        name: "Would-be Husk",
        userId: soleOwner,
        organizationId: org,
      });
      const grantee = await testApp.createTestUser({ email: "husk-grantee@example.com" });
      await testApp.addResourceAdmin("experiment", experiment.id, grantee);

      const result = await closeAccount(repository, soleOwner);

      assertFailure(result);
      expect(result.error.message).toContain("only owner of one or more organizations");
      expect(await isStillLive(soleOwner)).toBe(true);
    });

    // Admins can act on everything the organization holds but cannot grant ownership,
    // so they are not cover for the owner leaving.
    it("refuses the sole owner when the only other members are admins", async () => {
      const soleOwner = await testApp.createTestUser({ email: "owner-among-admins@example.com" });
      const org = await testApp.createOrganization();
      await testApp.addOrganizationMember(org, soleOwner, "owner");
      const orgAdmin = await testApp.createTestUser({ email: "only-an-admin@example.com" });
      await testApp.addOrganizationMember(org, orgAdmin, "admin");

      const result = await closeAccount(repository, soleOwner);

      assertFailure(result);
      expect(result.error.message).toContain("only owner of one or more organizations");
      expect(await isStillLive(soleOwner)).toBe(true);
    });

    it("allows the deletion while a second living owner remains", async () => {
      const leaving = await testApp.createTestUser({ email: "leaving-co-owner@example.com" });
      const staying = await testApp.createTestUser({ email: "staying-co-owner@example.com" });
      const org = await testApp.createOrganization();
      await testApp.addOrganizationMember(org, leaving, "owner");
      await testApp.addOrganizationMember(org, staying, "owner");

      assertSuccess(await closeAccount(repository, leaving));
    });

    // Everybody is the permanent sole owner of their own personal organization, so a
    // blocker that counted them would refuse every account deletion on the platform.
    it("never blocks on the user's own personal organization", async () => {
      const ordinary = await testApp.createTestUser({ email: "just-personal@example.com" });
      await testApp.personalOrganizationId(ordinary);

      assertSuccess(await closeAccount(repository, ordinary));
    });

    /**
     * Block until some backend is waiting on a lock. Both cases below hold the
     * organization's owner rows from a third connection and assert the operation
     * under test *stops* — which is the only way to prove it takes that lock at
     * all. Racing the two operations directly proves nothing: they interleave at
     * await points, so a run can serialize itself by accident and pass with no
     * locking whatsoever (verified — the earlier version of these tests did).
     */
    /** The backend PID a secondary handle, which holds one connection, runs everything on. */
    const backendPidOf = async (db: DatabaseInstance) => {
      const [{ pid }] = await db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
      return Number(pid);
    };

    /**
     * Wait until **that specific backend** is waiting on a lock. Scoped to the PID
     * rather than "anything in this database": the harness and the holder are also
     * connected, so an unscoped count can be satisfied by an unrelated waiter and
     * the assertion passes without the subject ever blocking.
     */
    const waitUntilBlocked = async (pid: number) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const [{ waiting }] = await testApp.database.execute<{ waiting: number }>(
          sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE pid = ${pid} AND wait_event_type = 'Lock'`,
        );
        if (Number(waiting) > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`backend ${pid} never blocked on the organization's owner lock`);
    };

    /**
     * Hold an organization's owner rows until the returned `release` is called.
     * `held` resolves only once the lock is actually taken, so a caller can start
     * the subject operation knowing it must contend rather than hoping it does.
     */
    const holdOrgOwnerLock = async (db: DatabaseInstance, organizationId: string) => {
      let release!: () => void;
      let acquired!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const held = new Promise<void>((resolve) => {
        acquired = resolve;
      });
      const holding = db.transaction(async (tx) => {
        await lockOrgOwnerships(tx, organizationId);
        acquired();
        await released;
      });
      await held;
      return { release, holding };
    };

    // Owner-only resources have no staffing grants at all, so the grant locks are
    // empty and serialize nothing. The organization's owner-membership rows are the
    // stable anchor both sides take instead — these two cases are what it is for.
    it("waits on the organization's owner lock, so co-owners cannot both step away", async () => {
      const blocker = createSecondaryDatabase();
      const deleter = createSecondaryDatabase();
      try {
        const deleterRepo = new UserRepository(deleter.database);

        const org = await testApp.createOrganization();
        const ownerA = await testApp.createTestUser({ email: "co-owner-a@example.com" });
        const ownerB = await testApp.createTestUser({ email: "co-owner-b@example.com" });
        await testApp.addOrganizationMember(org, ownerA, "owner");
        await testApp.addOrganizationMember(org, ownerB, "owner");
        const macro = await testApp.createMacro({
          name: `Co-owned ${faker.string.uuid()}`,
          createdBy: ownerA,
          organizationId: org,
        });
        // Owned outright: nobody holds a grant on it, so there is nothing for the
        // per-resource lock to take.
        expect(await staffingGrantCount(macro.id, "macro")).toBe(0);

        const deleterPid = await backendPidOf(deleter.database);
        const { release, holding } = await holdOrgOwnerLock(blocker.database, org);
        const deletion = closeAccount(deleterRepo, ownerA);
        await waitUntilBlocked(deleterPid);

        release();
        await holding;
        assertSuccess(await deletion);

        // With A gone, B is the sole living owner of the organization — so B is now
        // refused. Without the lock above the two could have decided simultaneously
        // and both left, and the organization would own a macro nobody answers for.
        const second = await closeAccount(repository, ownerB);
        assertFailure(second);
        expect(second.error.message).toContain("only owner of one or more organizations");
      } finally {
        await Promise.all([blocker.close(), deleter.close()]);
      }
    });

    /**
     * The same anchor, for an organization holding nothing at all. There are no
     * resources and therefore no grant rows anywhere in this scenario, so the owner
     * rows are the only thing the two deletions can contend on — without them both
     * co-owners would read two living owners and both commit, leaving an
     * organization nobody could ever grant ownership of again.
     */
    it("waits on the owner lock even when the organization owns nothing", async () => {
      const blocker = createSecondaryDatabase();
      const deleter = createSecondaryDatabase();
      try {
        const deleterRepo = new UserRepository(deleter.database);

        const org = await testApp.createOrganization();
        const ownerA = await testApp.createTestUser({ email: "empty-co-owner-a@example.com" });
        const ownerB = await testApp.createTestUser({ email: "empty-co-owner-b@example.com" });
        await testApp.addOrganizationMember(org, ownerA, "owner");
        await testApp.addOrganizationMember(org, ownerB, "owner");

        const deleterPid = await backendPidOf(deleter.database);
        const { release, holding } = await holdOrgOwnerLock(blocker.database, org);
        const deletion = closeAccount(deleterRepo, ownerA);
        await waitUntilBlocked(deleterPid);

        release();
        await holding;
        assertSuccess(await deletion);

        // B now reads the world A left behind, and is the last owner standing.
        const second = await closeAccount(repository, ownerB);
        assertFailure(second);
        expect(second.error.message).toContain("only owner of one or more organizations");
      } finally {
        await Promise.all([blocker.close(), deleter.close()]);
      }
    });

    it("makes resource creation wait on the same lock", async () => {
      const blocker = createSecondaryDatabase();
      const creator = createSecondaryDatabase();
      try {
        const creatorRepo = new MacroRepository(creator.database, testApp.module.get(CACHE_PORT));

        const soleOwner = await testApp.createTestUser({ email: "racing-create@example.com" });
        const personalOrg = await testApp.personalOrganizationId(soleOwner);

        const creatorPid = await backendPidOf(creator.database);
        const { release, holding } = await holdOrgOwnerLock(blocker.database, personalOrg);
        const creation = creatorRepo.create(
          {
            name: `Raced ${faker.string.uuid()}`,
            description: "d",
            language: "python",
            code: "eA==",
          },
          soleOwner,
          personalOrg,
        );
        // Creation takes the same anchor the deletion guard does — that ordering is
        // what makes the two cases below the only two possible outcomes.
        await waitUntilBlocked(creatorPid);

        release();
        await holding;
        assertSuccess(await creation);
      } finally {
        await Promise.all([blocker.close(), creator.close()]);
      }
    });

    /**
     * The deletion-first order, end to end. The lock orders the two operations; this
     * is what happens on the side of it where the deletion won.
     *
     * The two are not raced directly here. They contend for the same rows by
     * construction, so releasing them together decides the winner non-deterministically
     * — and the ordering itself is already pinned by the blocking assertions above.
     * What needs proving is the *outcome* once the deletion has committed, which is
     * exactly this sequence.
     */
    it("refuses a create from an account whose deletion already committed", async () => {
      const creator = createSecondaryDatabase();
      try {
        const creatorRepo = new MacroRepository(creator.database, testApp.module.get(CACHE_PORT));

        const soleOwner = await testApp.createTestUser({
          email: "deleted-then-creates@example.com",
        });
        const personalOrg = await testApp.personalOrganizationId(soleOwner);
        // Owns nothing yet, so the blocker lets the deletion through.
        assertSuccess(await closeAccount(repository, soleOwner));

        const creation = await creatorRepo.create(
          {
            name: `Posthumous ${faker.string.uuid()}`,
            description: "d",
            language: "python",
            code: "eA==",
          },
          soleOwner,
          personalOrg,
        );

        // Their workspace is a husk, so nobody inherits control and the only
        // candidate is the creator — who no longer exists. Granting admin to a
        // closed account would leave the macro with no living owner *and* no living
        // admin, so the create is refused instead.
        assertFailure(creation);
        expect(creation.error.message).toContain("closed account");

        const [macroRow] = await testApp.database
          .select({ id: macrosTable.id })
          .from(macrosTable)
          .where(eq(macrosTable.createdBy, soleOwner));
        expect(macroRow).toBeUndefined();
        const strandedGrants = await testApp.database
          .select({ id: resourceGrants.id })
          .from(resourceGrants)
          .where(eq(resourceGrants.granteeId, soleOwner));
        expect(strandedGrants).toEqual([]);
      } finally {
        await creator.close();
      }
    });

    // Liveness gates *every* seed, not only the husk one. Here the organization
    // has a perfectly good living owner, so the seed branch that fires is the
    // shared-org member one — and it must still refuse a closed account.
    it("refuses a create by a closed account even when the organization still has an owner", async () => {
      const creator = createSecondaryDatabase();
      try {
        const creatorRepo = new MacroRepository(creator.database, testApp.module.get(CACHE_PORT));

        const org = await testApp.createOrganization();
        const livingOwner = await testApp.createTestUser({ email: "still-here@example.com" });
        await testApp.addOrganizationMember(org, livingOwner, "owner");
        const departing = await testApp.createTestUser({ email: "departing-member@example.com" });
        await testApp.addOrganizationMember(org, departing, "member");

        // They own nothing, so nothing blocks their deletion.
        assertSuccess(await closeAccount(repository, departing));

        const creation = await creatorRepo.create(
          {
            name: `After death ${faker.string.uuid()}`,
            description: "d",
            language: "python",
            code: "eA==",
          },
          departing,
          org,
        );

        // A `member` needs a seeded grant to control what they create — but a grant
        // to a closed account is unreachable garbage: the deletion that closed it
        // swept their grants already and will never run again.
        assertFailure(creation);
        expect(creation.error.message).toContain("closed account");
        const stranded = await testApp.database
          .select({ id: resourceGrants.id })
          .from(resourceGrants)
          .where(eq(resourceGrants.granteeId, departing));
        expect(stranded).toEqual([]);
      } finally {
        await creator.close();
      }
    });

    // Deletion has to leave a marker even when there is nothing to stamp, or the
    // account stays indistinguishable from a living one forever.
    it("leaves a tombstone profile when deleting an account that never onboarded", async () => {
      const creator = createSecondaryDatabase();
      try {
        const creatorRepo = new MacroRepository(creator.database, testApp.module.get(CACHE_PORT));

        const preOnboarding = await testApp.createTestUser({
          email: "never-onboarded@example.com",
          createProfile: false,
        });
        const personalOrg = await testApp.personalOrganizationId(preOnboarding);

        assertSuccess(await closeAccount(repository, preOnboarding));

        // The marker exists and is scrubbed...
        const [tombstone] = await testApp.database
          .select()
          .from(profiles)
          .where(eq(profiles.userId, preOnboarding));
        expect(tombstone).toBeDefined();
        expect(tombstone.deletedAt).not.toBeNull();
        expect(tombstone.firstName).toBe("Deleted");

        // ...so they stop counting as a living owner of their own workspace...
        const [{ living }] = await testApp.database.execute<{ living: number }>(
          sql`SELECT count(*)::int AS living FROM (
                ${livingOrgOwnerIdsSql(sql`${personalOrg}::uuid`)}
              ) o`,
        );
        expect(Number(living)).toBe(0);

        // ...and a create on their behalf is refused rather than staffed to them.
        const creation = await creatorRepo.create(
          {
            name: `Ghost ${faker.string.uuid()}`,
            description: "d",
            language: "python",
            code: "eA==",
          },
          preOnboarding,
          personalOrg,
        );
        assertFailure(creation);
        expect(creation.error.message).toContain("closed account");
      } finally {
        await creator.close();
      }
    });

    it("survives two of the last two admins deleting concurrently", async () => {
      // Across two connections so the deletions genuinely overlap and the row lock
      // is what serializes them.
      const secondary = createSecondaryDatabase();
      try {
        const secondaryRepo = new UserRepository(secondary.database);

        // A husk-org experiment: its owner is gone, so the two admin grants are the
        // only thing keeping it answerable — which is when the invariant bites and
        // the race is worth running.
        const gone = await testApp.createTestUser({ email: "race-owner-n2@example.com" });
        const { experiment } = await testApp.createExperiment({
          name: "Deletion Race N2",
          userId: gone,
        });
        const adminA = await testApp.createTestUser({ email: "race-a-n2@example.com" });
        const adminB = await testApp.createTestUser({ email: "race-b-n2@example.com" });
        for (const granteeId of [adminA, adminB]) {
          await testApp.addResourceGrant({
            resourceType: "experiment",
            resourceId: experiment.id,
            granteeType: "user",
            granteeId,
            role: "admin",
          });
        }
        assertSuccess(await closeAccount(repository, gone));
        expect(await staffingGrantCount(experiment.id)).toBe(2);

        const outcomes = await Promise.all([
          closeAccount(secondaryRepo, adminA),
          closeAccount(repository, adminB),
        ]);

        // Exactly one deletion may win; the other must be refused so the experiment
        // keeps an admin.
        expect(outcomes.filter((r) => r.isSuccess())).toHaveLength(1);
        expect(await staffingGrantCount(experiment.id)).toBe(1);
      } finally {
        await secondary.close();
      }
    });

    /**
     * The per-resource lock order, asserted directly rather than through a deadlock:
     * two deletions racing on the same pair of resources only deadlock when their
     * plans return the pair in opposite orders, which is not something a test can
     * force out of Postgres — with `DISTINCT` on `(resource_type, resource_id)` the
     * two backends aggregate the same two keys and happen to agree. So this pins the
     * ordering itself: whatever order the grant rows were written in, the deletion
     * reaches the `macro` before the `workbook` (the fixed `resource_type, resource_id`
     * order), which is what makes the opposite-order cycle impossible.
     */
    it("takes its per-resource locks in a fixed order regardless of how the grants were written", async () => {
      const blocker = createSecondaryDatabase();
      const deleter = createSecondaryDatabase();
      try {
        const deleterRepo = new UserRepository(deleter.database);

        // Both resources stay owned by a living owner, so neither deletion is
        // refused — what is under test is the order the locks are taken in, not the
        // invariant.
        const keeper = await testApp.createTestUser({ email: "lock-order-keeper@example.com" });
        const macro = await createAuthoredResource("macro", keeper);
        const workbook = await createAuthoredResource("workbook", keeper);

        // Written in opposite orders on purpose: without an ORDER BY the two users'
        // rows come back in insertion order, so one would lock the macro first and the
        // other the workbook first.
        const macroFirst = await testApp.createTestUser({ email: "lock-order-macro@example.com" });
        const workbookFirst = await testApp.createTestUser({
          email: "lock-order-workbook@example.com",
        });
        for (const [granteeId, resourceType, resourceId] of [
          [macroFirst, "macro", macro.id],
          [macroFirst, "workbook", workbook.id],
          [workbookFirst, "workbook", workbook.id],
          [workbookFirst, "macro", macro.id],
        ] as const) {
          await testApp.addResourceGrant({
            resourceType,
            resourceId,
            granteeType: "user",
            granteeId,
            role: "admin",
          });
        }

        /** Whether the workbook's staffing rows are free right now. */
        const workbookIsUnlocked = async () => {
          try {
            await testApp.database.transaction(async (tx) => {
              await tx
                .select({ id: resourceGrants.id })
                .from(resourceGrants)
                .where(
                  and(
                    eq(resourceGrants.resourceType, "workbook"),
                    eq(resourceGrants.resourceId, workbook.id),
                  ),
                )
                .for("update", { noWait: true });
            });
            return true;
          } catch {
            // 55P03: somebody else holds them — here, only the deletion can.
            return false;
          }
        };

        const waitUntilBlocked = async () => {
          for (let attempt = 0; attempt < 100; attempt++) {
            const [{ waiting }] = await testApp.database.execute<{ waiting: number }>(
              sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                  WHERE datname = current_database() AND wait_event_type = 'Lock'`,
            );
            if (Number(waiting) > 0) return;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw new Error("the deletion never blocked on the seeded macro lock");
        };

        for (const leaving of [macroFirst, workbookFirst]) {
          let release!: () => void;
          const released = new Promise<void>((resolve) => {
            release = resolve;
          });
          // Hold the macro — first in the fixed order — from another connection.
          const holding = blocker.database.transaction(async (tx) => {
            await lockStaffingGrants(tx, "macro", macro.id);
            await released;
          });

          const deletion = closeAccount(deleterRepo, leaving);
          await waitUntilBlocked();

          // Blocked on the macro, so it cannot yet be holding the workbook — the
          // opposite order would have taken that lock first.
          expect(await workbookIsUnlocked()).toBe(true);

          release();
          await holding;
          assertSuccess(await deletion);
        }

        // Both deletions went through, so no admin grant is left on either — the
        // owning org's living owner is what still answers for them.
        expect(await staffingGrantCount(macro.id, "macro")).toBe(0);
        expect(await staffingGrantCount(workbook.id, "workbook")).toBe(0);
      } finally {
        await Promise.all([blocker.close(), deleter.close()]);
      }
    });
  });
});
