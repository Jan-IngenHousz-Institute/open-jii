import { faker } from "@faker-js/faker";
import { Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type {
  UserList,
  UserSearchResultList,
  User,
  DeletionBlockersResponse,
  UserProfileResponse,
} from "@repo/api/domains/user/user.schema";
import type { ErrorResponse } from "@repo/api/shared/errors";
import { accounts, eq, profiles, users } from "@repo/database";

import { failure, AppError } from "../../common/utils/fp-utils";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";
import { CreateUserProfileUseCase } from "../application/use-cases/create-user-profile/create-user-profile";
import { GetDeletionBlockersUseCase } from "../application/use-cases/get-deletion-blockers/get-deletion-blockers";
import { SearchUsersUseCase } from "../application/use-cases/search-users/search-users";

describe("UserController", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let searchUsersUseCase: SearchUsersUseCase;
  let createUserProfileUseCase: CreateUserProfileUseCase;
  let getDeletionBlockersUseCase: GetDeletionBlockersUseCase;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    searchUsersUseCase = testApp.module.get(SearchUsersUseCase);
    createUserProfileUseCase = testApp.module.get(CreateUserProfileUseCase);
    getDeletionBlockersUseCase = testApp.module.get(GetDeletionBlockersUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("searchUsers", () => {
    it("should return an empty array if no users match the search", async () => {
      const response: SuperTestResponse<UserList> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query({ query: "nonexistentuser" })
        .expect(StatusCodes.OK);

      expect(response.body).toEqual([]);
    });

    it.each([
      ["no query", {}],
      ["a one-character query", { query: "a" }],
      ["a one-character query padded with spaces", { query: "  a  " }],
      ["a limit above 20", { query: "ab", limit: 21 }],
      ["a zero limit", { query: "ab", limit: 0 }],
    ])("rejects %s with 400 rather than listing users", async (_label, query) => {
      await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query(query)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("should search users by name", async () => {
      // Create users with specific names.
      // Search is trigram-fuzzy and the ambient test user gets a random real name, so a
      // plain "Alice" also matches a generated "Alison". Keep the term unique.
      const firstName = `Alice${faker.string.alphanumeric(10)}`;
      await testApp.createTestUser({
        name: `${firstName} Smith`,
        email: `${firstName.toLowerCase()}@example.com`,
      });
      await testApp.createTestUser({
        name: "Bob Johnson",
        email: "bob@example.com",
      });

      const response: SuperTestResponse<UserSearchResultList> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query({ query: firstName })
        .expect(StatusCodes.OK);

      expect(response.body).toHaveLength(1);
      expect(`${response.body[0].firstName} ${response.body[0].lastName}`).toBe(
        `${firstName} Smith`,
      );
      expect(response.body[0].email).toBeNull();
      expect(JSON.stringify(response.body)).not.toContain(`${firstName.toLowerCase()}@example.com`);
    });

    it("resolves a complete address without echoing it", async () => {
      const email = `alice${faker.string.alphanumeric(10).toLowerCase()}@example.com`;
      const userId = await testApp.createTestUser({ name: "Alice Smith", email });

      const response: SuperTestResponse<UserSearchResultList> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query({ query: email })
        .expect(StatusCodes.OK);

      expect(response.body.map((user) => user.userId)).toEqual([userId]);
      expect(response.body[0].email).toBeNull();
      expect(JSON.stringify(response.body).toLowerCase()).not.toContain(email);
    });

    it("ranks an exact address ahead of more name matches than the page limit", async () => {
      const email = "crowded@example.com";
      const targetId = await testApp.createTestUser({ name: "Zelda Target", email });
      for (let i = 0; i < 21; i++) {
        await testApp.createTestUser({ name: `${email} Candidate ${i}` });
      }

      const response: SuperTestResponse<UserSearchResultList> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query({ query: email.toUpperCase(), limit: 20 })
        .expect(StatusCodes.OK);

      expect(response.body).toHaveLength(20);
      expect(response.body[0]).toMatchObject({ userId: targetId, email: null, matchedEmail: true });
      for (const candidate of response.body.slice(1))
        expect(candidate).toMatchObject({ matchedEmail: false });
      expect(response.body.every((candidate) => candidate.email === null)).toBe(true);
    });

    it("shows an organization admin their members' addresses", async () => {
      const orgId = await testApp.createOrganization();
      await testApp.addOrganizationMember(orgId, testUserId, "admin");
      const firstName = `Member${faker.string.alphanumeric(10)}`;
      const memberId = await testApp.createTestUser({
        name: `${firstName} Smith`,
        email: "member@example.com",
      });
      await testApp.addOrganizationMember(orgId, memberId, "member");

      const response: SuperTestResponse<UserSearchResultList> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query({ query: firstName })
        .expect(StatusCodes.OK);

      expect(response.body).toEqual([
        expect.objectContaining({ userId: memberId, email: "member@example.com" }),
      ]);
    });

    it("should search users with partial name match", async () => {
      // Create users with similar names
      const firstName = `Alice${faker.string.alphanumeric(10)}`;
      await testApp.createTestUser({
        name: `${firstName} Smith`,
        email: `${firstName.toLowerCase()}@example.com`,
      });
      await testApp.createTestUser({
        name: `${firstName} Johnson`,
        email: `${firstName.toLowerCase()}.johnson@example.com`,
      });

      const response: SuperTestResponse<UserSearchResultList> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query({ query: firstName })
        .expect(StatusCodes.OK);

      expect(response.body).toHaveLength(2);
      expect(response.body.every((u) => `${u.firstName} ${u.lastName}`.includes(firstName))).toBe(
        true,
      );
    });

    it("should apply limit and offset for pagination", async () => {
      // Create multiple users
      const userIds: string[] = [];
      for (let i = 0; i < 5; i++) {
        const userId = await testApp.createTestUser({
          name: `Pagewright ${i}`,
          email: `user${i}@example.com`,
        });
        userIds.push(userId);
      }

      // Get first 2 users
      const firstPageResponse: SuperTestResponse<UserSearchResultList> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query({ query: "Pagewright", limit: 2, offset: 0 })
        .expect(StatusCodes.OK);

      expect(firstPageResponse.body).toHaveLength(2);

      // Get next 2 users
      const secondPageResponse: SuperTestResponse<UserSearchResultList> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query({ query: "Pagewright", limit: 2, offset: 2 })
        .expect(StatusCodes.OK);

      expect(secondPageResponse.body).toHaveLength(2);

      // Ensure no overlap between pages
      const firstPageIds = firstPageResponse.body.map((u) => u.userId);
      const secondPageIds = secondPageResponse.body.map((u) => u.userId);
      expect(firstPageIds.some((id) => secondPageIds.includes(id))).toBe(false);
    });

    it("should return 401 if not authenticated", async () => {
      await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withoutAuth()
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 500 when use case returns failure", async () => {
      vi.spyOn(searchUsersUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      await testApp
        .get(testApp.resolveOrpcPath(contract.users.searchUsers))
        .withAuth(testUserId)
        .query({ query: "ab" })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("getUser", () => {
    it("should return a user by ID without their address", async () => {
      const userEmail = faker.internet.email();
      const userId = await testApp.createTestUser({ email: userEmail });

      const path = testApp.resolveOrpcPath(contract.users.getUser, {
        id: userId,
      });

      const response: SuperTestResponse<User> = await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body).toMatchObject({ id: userId, email: null });
      expect(JSON.stringify(response.body)).not.toContain(userEmail);
    });

    it("returns a member's address to an owner of their organization", async () => {
      const orgId = await testApp.createOrganization();
      await testApp.addOrganizationMember(orgId, testUserId, "owner");
      const memberId = await testApp.createTestUser({ email: "member@example.com" });
      await testApp.addOrganizationMember(orgId, memberId, "member");

      const response: SuperTestResponse<User> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.getUser, { id: memberId }))
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body.email).toBe("member@example.com");
    });

    it.each([
      ["deactivated", { activated: false }],
      ["deleted", { deletedAt: new Date() }],
    ])("answers 404 for a %s user, like an unknown id", async (_label, options) => {
      const userId = await testApp.createTestUser(options);

      await testApp
        .get(testApp.resolveOrpcPath(contract.users.getUser, { id: userId }))
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("should return 404 if user does not exist", async () => {
      const nonExistentId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.users.getUser, {
        id: nonExistentId,
      });

      await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND)
        .expect(({ body }: { body: ErrorResponse }) => {
          expect(body.message).toContain("not found");
        });
    });

    it("should return 400 for invalid UUID", async () => {
      const invalidId = "invalid-uuid";
      const path = testApp.resolveOrpcPath(contract.users.getUser, {
        id: invalidId,
      });

      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 401 if not authenticated", async () => {
      const path = testApp.resolveOrpcPath(contract.users.getUser, {
        id: testUserId,
      });

      await testApp.get(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("should allow user to get their own profile", async () => {
      const userEmail = faker.internet.email();
      const userId = await testApp.createTestUser({ email: userEmail });

      const path = testApp.resolveOrpcPath(contract.users.getUser, {
        id: userId,
      });

      const response: SuperTestResponse<User> = await testApp
        .get(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toMatchObject({
        id: userId,
        email: userEmail,
      });
    });

    it("should allow user to get other users' profiles", async () => {
      // Create another user
      const otherUserId = await testApp.createTestUser({
        name: "Other User",
        email: "other@example.com",
      });

      const path = testApp.resolveOrpcPath(contract.users.getUser, {
        id: otherUserId,
      });

      const response: SuperTestResponse<User> = await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body).toMatchObject({
        id: otherUserId,
        email: null,
        name: "Other User",
      });
    });
  });

  describe("createUserProfile", () => {
    const termsVersion = "master:terms1:en-US:2026-03-01T09:00:00.000Z";
    const save = (userId: string, body: Record<string, unknown>) =>
      testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(userId)
        .send(body);

    async function registration(userId: string) {
      const [row] = await testApp.database
        .select({
          registered: users.registered,
          acceptedAt: users.termsAcceptedAt,
          termsVersion: users.termsVersion,
        })
        .from(users)
        .where(eq(users.id, userId));
      return row;
    }

    it.each([
      {},
      { termsVersion },
      { acceptedTerms: false, termsVersion },
      { acceptedTerms: "true", termsVersion },
      { acceptedTerms: true },
      { acceptedTerms: true, termsVersion: "arbitrary" },
    ])(
      "refuses registration without explicit acceptance (%j) and writes nothing",
      async (terms) => {
        const id = await testApp.createTestUser({ registered: false, createProfile: false });
        await save(id, { firstName: "Ada", lastName: "Lovelace", ...terms }).expect(
          StatusCodes.BAD_REQUEST,
        );
        expect(await registration(id)).toEqual({
          registered: false,
          acceptedAt: null,
          termsVersion: null,
        });
        expect(
          await testApp.database.select().from(profiles).where(eq(profiles.userId, id)),
        ).toEqual([]);
      },
    );

    it("requires acceptance for a first profile even if the account was already marked registered", async () => {
      const id = await testApp.createTestUser({ registered: true, createProfile: false });
      await save(id, { firstName: "Ada", lastName: "Lovelace" }).expect(StatusCodes.BAD_REQUEST);
      expect(await registration(id)).toEqual({
        registered: true,
        acceptedAt: null,
        termsVersion: null,
      });
    });

    it("records the publication and server time once, even on a retry after republishing", async () => {
      const id = await testApp.createTestUser({ registered: false, createProfile: false });
      const body = {
        firstName: "Ada",
        lastName: "Lovelace",
        acceptedTerms: true,
        termsVersion,
        termsAcceptedAt: "2000-01-01",
      };
      await save(id, body).expect(StatusCodes.CREATED);
      const first = await registration(id);
      expect(first.registered).toBe(true);
      expect(first.termsVersion).toBe(termsVersion);
      expect(first.acceptedAt).toBeInstanceOf(Date);
      expect(first.acceptedAt?.getUTCFullYear()).not.toBe(2000);

      await save(id, {
        ...body,
        termsVersion: "master:terms1:en-US:2026-04-02T09:00:00.000Z",
      }).expect(StatusCodes.CREATED);
      await save(id, { bio: "Mathematician" }).expect(StatusCodes.CREATED);
      expect(await registration(id)).toEqual(first);
      const response = await testApp
        .get(testApp.resolveOrpcPath(contract.users.getUser, { id }))
        .withAuth(id)
        .expect(StatusCodes.OK);
      expect(response.body).not.toHaveProperty("termsAcceptedAt");
      expect(response.body).not.toHaveProperty("termsVersion");
    });

    it("requires acceptance to finish an incomplete registration even if a profile exists", async () => {
      const id = await testApp.createTestUser({ registered: false });
      const name = { firstName: "Ada", lastName: "Lovelace" };
      await save(id, name).expect(StatusCodes.BAD_REQUEST);
      expect(await registration(id)).toEqual({
        registered: false,
        acceptedAt: null,
        termsVersion: null,
      });
      await save(id, { ...name, acceptedTerms: true, termsVersion }).expect(StatusCodes.CREATED);
      const account = await registration(id);
      expect(account.registered).toBe(true);
      expect(account.acceptedAt).toBeInstanceOf(Date);
    });

    it("does not invent acceptance dates for edits to a previously registered account", async () => {
      await save(testUserId, { acceptedTerms: true, termsVersion }).expect(StatusCodes.BAD_REQUEST);
      await save(testUserId, { activated: false, acceptedTerms: true, termsVersion }).expect(
        StatusCodes.CREATED,
      );
      expect(await registration(testUserId)).toEqual({
        registered: true,
        acceptedAt: null,
        termsVersion: null,
      });
    });

    it("should successfully create a user profile", async () => {
      const response = await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(testUserId)
        .send({ firstName: "Test", lastName: "User" })
        .expect(StatusCodes.CREATED);

      expect(response.body).toEqual({});
    });

    it("should successfully create a user profile with bio", async () => {
      const response = await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(testUserId)
        .send({
          firstName: "Test",
          lastName: "User",
          bio: "Software developer with experience in Node.js and React.",
        })
        .expect(StatusCodes.CREATED);

      expect(response.body).toEqual({});
    });

    it("answers 400 and creates nothing when a first profile has no last name", async () => {
      const newUserId = await testApp.createTestUser({ createProfile: false });

      await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(newUserId)
        .send({ firstName: "Test", acceptedTerms: true, termsVersion })
        .expect(StatusCodes.BAD_REQUEST);

      await testApp
        .get(testApp.resolveOrpcPath(contract.users.getUserProfile, { id: newUserId }))
        .withAuth(newUserId)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("saves a field without the name and keeps the stored name", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(testUserId)
        .send({ firstName: "Amara", lastName: "Okafor" })
        .expect(StatusCodes.CREATED);

      await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(testUserId)
        .send({ affiliation: "KNUST" })
        .expect(StatusCodes.CREATED);

      const res: SuperTestResponse<UserProfileResponse> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.getUserProfile, { id: testUserId }))
        .withAuth(testUserId)
        .expect(StatusCodes.OK);
      expect(res.body).toMatchObject({
        firstName: "Amara",
        lastName: "Okafor",
        affiliation: "KNUST",
      });
    });

    it.each([
      ["an empty body", {}],
      ["only unknown keys", { junk: 1 }],
      ["only the lists an edit started from", { expectedResearchInterests: [], expectedLinks: [] }],
    ])(
      "answers 400 to %s for an existing profile, writes nothing and logs no error",
      async (_, body) => {
        const profileRow = () =>
          testApp.database.select().from(profiles).where(eq(profiles.userId, testUserId));
        const before = await profileRow();
        const errorLog = vi.spyOn(Logger.prototype, "error");

        const res: SuperTestResponse<ErrorResponse> = await testApp
          .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
          .withAuth(testUserId)
          .send(body)
          .expect(StatusCodes.BAD_REQUEST);

        expect(res.body.message).toBe("There is nothing to save in this request");
        expect(await profileRow()).toEqual(before);
        expect(errorLog).not.toHaveBeenCalled();
      },
    );

    it("asks for the name when a person accepts the terms without supplying one", async () => {
      const newUserId = await testApp.createTestUser({ createProfile: false });

      const res: SuperTestResponse<ErrorResponse> = await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(newUserId)
        .send({ acceptedTerms: true, termsVersion })
        .expect(StatusCodes.BAD_REQUEST);

      expect(res.body.message).toBe("A first and last name are needed to create a profile");
    });

    it("still refuses a name shorter than two characters", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(testUserId)
        .send({ firstName: "T", lastName: "User" })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 401 if not authenticated", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withoutAuth()
        .send({ firstName: "Test", lastName: "User" })
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 500 when use case returns failure", async () => {
      vi.spyOn(createUserProfileUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(testUserId)
        .send({ firstName: "Test", lastName: "User" })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });
  describe("getUserProfile", () => {
    it("should return the user's profile by ID", async () => {
      // Arrange: create a user and a profile for that user
      const userEmail = faker.internet.email();
      const userId = await testApp.createTestUser({ email: userEmail });

      // create profile via API to match real flow
      await testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(userId)
        .send({
          firstName: "Ada",
          lastName: "Lovelace",
          bio: "Math enjoyer",
        })
        .expect(StatusCodes.CREATED);

      const path = testApp.resolveOrpcPath(contract.users.getUserProfile, { id: userId });

      // Act
      const res = await testApp.get(path).withAuth(userId).expect(StatusCodes.OK);

      expect(res.body).toMatchObject({
        firstName: "Ada",
        lastName: "Lovelace",
        bio: "Math enjoyer",
      });
    });

    describe("the ORCID iD", () => {
      const orcidId = "0000-0002-1825-0097";

      const createProfile = (userId: string, body: Record<string, unknown> = {}) =>
        testApp
          .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
          .withAuth(userId)
          .send({ firstName: "Amara", lastName: "Okafor", bio: "Plant physiologist", ...body })
          .expect(StatusCodes.CREATED);

      const connectOrcid = async (userId: string) => {
        const [row] = await testApp.database
          .insert(accounts)
          .values({ userId, providerId: "orcid", accountId: orcidId })
          .returning({ id: accounts.id });
        return row.id;
      };

      const readProfile = async (profileId: string, viewerId: string) => {
        const res: SuperTestResponse<UserProfileResponse> = await testApp
          .get(testApp.resolveOrpcPath(contract.users.getUserProfile, { id: profileId }))
          .withAuth(viewerId)
          .expect(StatusCodes.OK);
        return res.body;
      };

      it("reads the owner's exact iD", async () => {
        await createProfile(testUserId);
        await connectOrcid(testUserId);

        expect((await readProfile(testUserId, testUserId)).orcidId).toBe(orcidId);
      });

      it("reads null for an owner without ORCID", async () => {
        await createProfile(testUserId);

        expect((await readProfile(testUserId, testUserId)).orcidId).toBeNull();
      });

      it("reads null for another signed-in person while the owner is connected", async () => {
        await createProfile(testUserId);
        await connectOrcid(testUserId);
        const viewerId = await testApp.createTestUser({});

        expect(await readProfile(testUserId, viewerId)).toMatchObject({
          firstName: "Amara",
          lastName: "Okafor",
          bio: "Plant physiologist",
          orcidId: null,
        });
      });

      it("reads null once the ORCID account is removed", async () => {
        await createProfile(testUserId);
        const accountId = await connectOrcid(testUserId);
        expect((await readProfile(testUserId, testUserId)).orcidId).toBe(orcidId);

        await testApp.database.delete(accounts).where(eq(accounts.id, accountId));

        expect((await readProfile(testUserId, testUserId)).orcidId).toBeNull();
      });

      it("stores nothing when a profile save carries an iD", async () => {
        await createProfile(testUserId, { orcidId });

        expect((await readProfile(testUserId, testUserId)).orcidId).toBeNull();
        const rows = await testApp.database
          .select({ id: accounts.id })
          .from(accounts)
          .where(eq(accounts.userId, testUserId));
        expect(rows).toEqual([]);
      });

      it("reads null for the owner of a deactivated profile, and the iD again once reactivated", async () => {
        await createProfile(testUserId, { activated: false });
        await connectOrcid(testUserId);

        expect(await readProfile(testUserId, testUserId)).toMatchObject({
          firstName: "Unknown",
          lastName: "User",
          bio: null,
          orcidId: null,
        });

        await createProfile(testUserId, { activated: true });

        expect(await readProfile(testUserId, testUserId)).toMatchObject({
          firstName: "Amara",
          orcidId,
        });
      });

      it("reads the owner's iD when the owner asks with the id upper-cased", async () => {
        await createProfile(testUserId);
        await connectOrcid(testUserId);

        expect((await readProfile(testUserId.toUpperCase(), testUserId)).orcidId).toBe(orcidId);
      });

      it("reads null for another person who asks with the id upper-cased", async () => {
        await createProfile(testUserId);
        await connectOrcid(testUserId);
        const viewerId = await testApp.createTestUser({});

        expect((await readProfile(testUserId.toUpperCase(), viewerId)).orcidId).toBeNull();
      });
    });

    it("should return 404 if user profile does not exist", async () => {
      const nonExistentId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.users.getUserProfile, {
        id: nonExistentId,
      });

      await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND)
        .expect(({ body }: { body: ErrorResponse }) => {
          expect(body.message.toLowerCase()).toContain("not found");
        });
    });

    it("should return 400 for invalid UUID", async () => {
      const path = testApp.resolveOrpcPath(contract.users.getUserProfile, {
        id: "invalid-uuid",
      });

      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 401 if not authenticated", async () => {
      const path = testApp.resolveOrpcPath(contract.users.getUserProfile, { id: testUserId });

      await testApp.get(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("profile fields", () => {
    const name = { firstName: "Amara", lastName: "Okafor" };
    const fields = {
      position: "Lab manager",
      affiliation: "Kwame Nkrumah University of Science and Technology",
      country: "GH",
      links: [{ label: "Lab", url: "https://knust.edu.gh/x" }],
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

    const save = (userId: string, body: Record<string, unknown>) =>
      testApp
        .post(testApp.resolveOrpcPath(contract.users.createUserProfile))
        .withAuth(userId)
        .send(body);

    const readProfile = async (profileId: string, viewerId: string) => {
      const res: SuperTestResponse<UserProfileResponse> = await testApp
        .get(testApp.resolveOrpcPath(contract.users.getUserProfile, { id: profileId }))
        .withAuth(viewerId)
        .expect(StatusCodes.OK);
      return res.body;
    };

    it("answers 409 with a message when a list changed since the edit started, and writes nothing", async () => {
      await save(testUserId, { ...name, ...fields, ...fromEmpty }).expect(StatusCodes.CREATED);

      const res: SuperTestResponse<ErrorResponse> = await save(testUserId, {
        researchInterests: ["cowpea", "drought", "sorghum"],
        expectedResearchInterests: ["cowpea"],
      }).expect(StatusCodes.CONFLICT);

      expect(res.body.message).toBe(
        "The list was changed since this edit started, so the change was not saved",
      );
      expect((await readProfile(testUserId, testUserId)).researchInterests).toEqual(
        fields.researchInterests,
      );
    });

    it("are empty on a profile that never set them", async () => {
      await save(testUserId, name).expect(StatusCodes.CREATED);

      expect(await readProfile(testUserId, testUserId)).toMatchObject(empty);
    });

    it.each(Object.entries(fields))("round-trips %s", async (key, value) => {
      await save(testUserId, { ...name, [key]: value, ...fromEmpty }).expect(StatusCodes.CREATED);

      expect((await readProfile(testUserId, testUserId))[key as keyof typeof fields]).toEqual(
        value,
      );
    });

    it("stores the trimmed value and clears on an empty string", async () => {
      await save(testUserId, { ...name, position: "  Lab manager  " }).expect(StatusCodes.CREATED);
      expect((await readProfile(testUserId, testUserId)).position).toBe("Lab manager");

      await save(testUserId, { ...name, position: "" }).expect(StatusCodes.CREATED);
      expect((await readProfile(testUserId, testUserId)).position).toBeNull();
    });

    it.each([
      ["researchInterests", { researchInterests: ["cowpea"] }],
      ["links", { links: [{ label: "Lab", url: "https://lab.example.org" }] }],
    ])(
      "answers 400 to %s saved to an existing profile without the list it started from",
      async (_, body) => {
        await save(testUserId, { ...name, ...fields, ...fromEmpty }).expect(StatusCodes.CREATED);

        const res: SuperTestResponse<ErrorResponse> = await save(testUserId, body).expect(
          StatusCodes.BAD_REQUEST,
        );

        expect(res.body.message).toBe(
          "A list saved to an existing profile needs the list its edit started from",
        );
        expect(await readProfile(testUserId, testUserId)).toMatchObject(fields);
      },
    );

    it("accepts lists without a starting list when they create the profile", async () => {
      const newUserId = await testApp.createTestUser({ createProfile: false });

      await save(newUserId, {
        ...name,
        ...fields,
        acceptedTerms: true,
        termsVersion: "master:terms1:en-US:2026-03-01T09:00:00.000Z",
      }).expect(StatusCodes.CREATED);

      expect(await readProfile(newUserId, newUserId)).toMatchObject(fields);
    });

    it("refuses a sixth link with 400 and keeps what was stored", async () => {
      await save(testUserId, { ...name, ...fields, ...fromEmpty }).expect(StatusCodes.CREATED);
      const links = Array.from({ length: 6 }, (_, i) => ({
        label: `Link ${i}`,
        url: `https://example.org/${i}`,
      }));

      await save(testUserId, { ...name, links, expectedLinks: fields.links }).expect(
        StatusCodes.BAD_REQUEST,
      );

      expect((await readProfile(testUserId, testUserId)).links).toEqual(fields.links);
    });

    it("refuses an eleventh interest with 400", async () => {
      const researchInterests = Array.from({ length: 11 }, (_, i) => `interest ${i}`);

      await save(testUserId, { ...name, researchInterests, ...fromEmpty }).expect(
        StatusCodes.BAD_REQUEST,
      );
    });

    it.each(["javascript:alert(1)", "data:text/html,x", "knust.edu.gh/x"])(
      "refuses the link address %j with 400",
      async (url) => {
        await save(testUserId, { ...name, links: [{ label: "Lab", url }], ...fromEmpty }).expect(
          StatusCodes.BAD_REQUEST,
        );
      },
    );

    it("leaves the other four when one is saved", async () => {
      await save(testUserId, { ...name, ...fields, ...fromEmpty }).expect(StatusCodes.CREATED);

      await save(testUserId, { ...name, country: "NL" }).expect(StatusCodes.CREATED);

      expect(await readProfile(testUserId, testUserId)).toMatchObject({
        ...fields,
        country: "NL",
      });
    });

    it("leaves all five when the registration body is saved", async () => {
      await save(testUserId, {
        ...name,
        bio: "Plant physiologist",
        ...fields,
        ...fromEmpty,
      }).expect(StatusCodes.CREATED);

      await save(testUserId, {
        ...name,
        avatarUrl: "https://example.com/avatar.png",
      }).expect(StatusCodes.CREATED);

      expect(await readProfile(testUserId, testUserId)).toMatchObject({
        ...fields,
        bio: "Plant physiologist",
        avatarUrl: "https://example.com/avatar.png",
      });
    });

    it("are empty for another signed-in person, who reads the name and bio as before", async () => {
      await save(testUserId, {
        ...name,
        bio: "Plant physiologist",
        ...fields,
        ...fromEmpty,
      }).expect(StatusCodes.CREATED);
      const viewerId = await testApp.createTestUser({});

      expect(await readProfile(testUserId, viewerId)).toMatchObject({
        ...name,
        bio: "Plant physiologist",
        ...empty,
      });
    });
  });

  describe("deleteUser", () => {
    it("should successfully soft-delete the caller's own account and scrub PII", async () => {
      const userToDeleteId = await testApp.createTestUser({
        email: "delete-me@example.com",
        name: "User ToDelete",
      });

      const path = testApp.resolveOrpcPath(contract.users.deleteUser, {
        id: userToDeleteId,
      });

      // Act: account deletion is self-service, so the caller is the account holder.
      await testApp.delete(path).withAuth(userToDeleteId).expect(StatusCodes.NO_CONTENT);

      // Assert: the row survives with its PII scrubbed, and nobody else can look it up.
      const [row] = await testApp.database
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, userToDeleteId));
      expect(row.email).toMatch(/^deleted-/);
      expect(row.name).toBe("Deleted User");

      await testApp
        .get(testApp.resolveOrpcPath(contract.users.getUser, { id: userToDeleteId }))
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("should return 403 when deleting another user's account, leaving it intact", async () => {
      const otherUserId = await testApp.createTestUser({
        email: "not-yours@example.com",
        name: "Other User",
      });

      const path = testApp.resolveOrpcPath(contract.users.deleteUser, {
        id: otherUserId,
      });

      await testApp
        .delete(path)
        .withAuth(testUserId)
        .expect(StatusCodes.FORBIDDEN)
        .expect(({ body }: { body: ErrorResponse }) => {
          expect(body.message.toLowerCase()).toContain("your own");
        });

      // The target account must be untouched — not merely un-erased, but unscrubbed.
      const [row] = await testApp.database
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, otherUserId));
      expect(row.email).toBe("not-yours@example.com");
      expect(row.name).toBe("Other User");
    });

    it("should return 403, not 404, for an account id that does not exist", async () => {
      // A target that is not the caller is refused before the use case looks it up, so
      // the response cannot be used to probe which account ids are real. The use case's
      // own not-found path is covered where it can still be reached, in its unit spec.
      const nonExistentId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.users.deleteUser, {
        id: nonExistentId,
      });

      await testApp
        .delete(path)
        .withAuth(testUserId)
        .expect(StatusCodes.FORBIDDEN)
        .expect(({ body }: { body: ErrorResponse }) => {
          expect(body.message.toLowerCase()).not.toContain("not found");
        });
    });

    it("should return 400 for invalid UUID", async () => {
      const path = testApp.resolveOrpcPath(contract.users.deleteUser, {
        id: "invalid-uuid",
      });

      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 401 if not authenticated", async () => {
      const userToDeleteId = await testApp.createTestUser({
        email: "delete-without-auth@example.com",
      });

      const path = testApp.resolveOrpcPath(contract.users.deleteUser, {
        id: userToDeleteId,
      });

      await testApp.delete(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("getDeletionBlockers", () => {
    it("returns an empty list when the user administers nothing", async () => {
      const path = testApp.resolveOrpcPath(contract.users.getDeletionBlockers, {
        id: testUserId,
      });

      const response: SuperTestResponse<DeletionBlockersResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual({ resources: [], organizations: [] });
    });

    it("lists resources where the user is the only admin, with their collaborators as candidates", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Sole Admin Experiment",
        userId: testUserId,
      });
      const memberId = await testApp.createTestUser({ email: "member@example.com" });
      await testApp.addExperimentCollaborator(experiment.id, memberId);
      // A macro blocks the same way, and carries no lifecycle status.
      const macro = await testApp.createMacro({
        name: `Sole Admin Macro ${crypto.randomUUID()}`,
        createdBy: testUserId,
      });

      const path = testApp.resolveOrpcPath(contract.users.getDeletionBlockers, {
        id: testUserId,
      });

      const response: SuperTestResponse<DeletionBlockersResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body.resources).toHaveLength(2);
      const byType = Object.fromEntries(
        response.body.resources.map((resource) => [resource.resourceType, resource]),
      );
      expect(byType.experiment).toMatchObject({
        id: experiment.id,
        name: experiment.name,
        status: "active",
      });
      expect(byType.experiment.candidates.map((c) => c.userId)).toEqual([memberId]);
      expect(byType.macro).toMatchObject({ id: macro.id, name: macro.name, status: null });
    });

    // A sibling key, not a pseudo resource: an organization is cleared by promoting
    // another owner or deleting it, never by the dialog's admin hand-off.
    it("lists shared organizations the user is the sole owner of, separately from resources", async () => {
      const org = await testApp.createOrganization("Solo Lab", { slug: "solo-lab" });
      await testApp.addOrganizationMember(org, testUserId, "owner");

      const path = testApp.resolveOrpcPath(contract.users.getDeletionBlockers, {
        id: testUserId,
      });

      const response: SuperTestResponse<DeletionBlockersResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual({
        resources: [],
        organizations: [{ id: org, name: "Solo Lab", slug: "solo-lab" }],
      });
    });

    it("returns 403 when requesting another user's deletion blockers", async () => {
      const otherUserId = await testApp.createTestUser({ email: "someone-else@example.com" });
      const path = testApp.resolveOrpcPath(contract.users.getDeletionBlockers, {
        id: otherUserId,
      });

      await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.FORBIDDEN)
        .expect(({ body }: { body: ErrorResponse }) => {
          expect(body.message.toLowerCase()).toContain("your own");
        });
    });

    it("returns 400 for an invalid UUID", async () => {
      const path = testApp.resolveOrpcPath(contract.users.getDeletionBlockers, {
        id: "invalid-uuid",
      });

      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 401 if not authenticated", async () => {
      const path = testApp.resolveOrpcPath(contract.users.getDeletionBlockers, {
        id: testUserId,
      });

      await testApp.get(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("returns 500 when the use case returns failure", async () => {
      vi.spyOn(getDeletionBlockersUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      const path = testApp.resolveOrpcPath(contract.users.getDeletionBlockers, {
        id: testUserId,
      });

      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });
});
