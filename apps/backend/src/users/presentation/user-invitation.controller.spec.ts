import { faker } from "@faker-js/faker";
import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type { Invitation } from "@repo/api/domains/user/user.schema";
import { and, eq, invitations, users } from "@repo/database";

import { success, failure, AppError } from "../../common/utils/fp-utils";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";
import { CreateInvitationUseCase } from "../application/use-cases/create-invitation/create-invitation";
import { GetInvitationsUseCase } from "../application/use-cases/get-invitations/get-invitations";
import type { EmailPort } from "../core/ports/email.port";
import { EMAIL_PORT } from "../core/ports/email.port";
import { UserRepository } from "../core/repositories/user.repository";

describe("InvitationController", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let emailPort: EmailPort;
  let createUseCase: CreateInvitationUseCase;
  let getUseCase: GetInvitationsUseCase;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    emailPort = testApp.module.get(EMAIL_PORT);
    createUseCase = testApp.module.get(CreateInvitationUseCase);
    getUseCase = testApp.module.get(GetInvitationsUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("createInvitation", () => {
    it("should create an invitation and return 201", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Controller Create Test",
        userId: testUserId,
      });

      vi.spyOn(emailPort, "sendInvitationEmail").mockResolvedValue(success(undefined));

      const path = testApp.resolveOrpcPath(contract.users.createInvitation, {});

      const response: SuperTestResponse<Invitation> = await testApp
        .post(path)
        .withAuth(testUserId)
        .send({
          resourceType: "experiment",
          resourceId: experiment.id,
          email: "user1@example.com",
        })
        .expect(StatusCodes.CREATED);

      expect(response.body).toMatchObject({
        email: "user1@example.com",
        tier: "viewer",
        status: "pending",
        resourceId: experiment.id,
        resourceType: "experiment",
      });
    });

    it("should return 401 if not authenticated", async () => {
      const path = testApp.resolveOrpcPath(contract.users.createInvitation, {});

      await testApp
        .post(path)
        .withoutAuth()
        .send({
          resourceType: "experiment",
          resourceId: faker.string.uuid(),
          email: "user@example.com",
        })
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 400 for invalid body", async () => {
      const path = testApp.resolveOrpcPath(contract.users.createInvitation, {});

      await testApp.post(path).withAuth(testUserId).send({}).expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 500 when use case returns failure", async () => {
      vi.spyOn(createUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Unexpected error")),
      );

      const path = testApp.resolveOrpcPath(contract.users.createInvitation, {});

      await testApp
        .post(path)
        .withAuth(testUserId)
        .send({
          resourceType: "experiment",
          resourceId: faker.string.uuid(),
          email: "test@example.com",
        })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("listInvitations", () => {
    it("should return pending invitations for a resource", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Controller List Test",
        userId: testUserId,
      });

      vi.spyOn(emailPort, "sendInvitationEmail").mockResolvedValue(success(undefined));

      // Create an invitation first
      const createPath = testApp.resolveOrpcPath(contract.users.createInvitation, {});
      await testApp
        .post(createPath)
        .withAuth(testUserId)
        .send({
          resourceType: "experiment",
          resourceId: experiment.id,
          email: "listed@example.com",
        })
        .expect(StatusCodes.CREATED);

      // Now list
      const listPath = testApp.resolveOrpcPath(contract.users.listInvitations, {});

      const response: SuperTestResponse<Invitation[]> = await testApp
        .get(listPath)
        .withAuth(testUserId)
        .query({ resourceType: "experiment", resourceId: experiment.id })
        .expect(StatusCodes.OK);

      expect(response.body).toHaveLength(1);
      expect(response.body[0]).toMatchObject({
        email: "listed@example.com",
        status: "pending",
        resourceName: "Controller List Test",
      });
    });

    it("should return 401 if not authenticated", async () => {
      const listPath = testApp.resolveOrpcPath(contract.users.listInvitations, {});

      await testApp
        .get(listPath)
        .withoutAuth()
        .query({ resourceType: "experiment", resourceId: faker.string.uuid() })
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 500 when use case returns failure", async () => {
      vi.spyOn(getUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Unexpected error")),
      );

      const listPath = testApp.resolveOrpcPath(contract.users.listInvitations, {});

      await testApp
        .get(listPath)
        .withAuth(testUserId)
        .query({ resourceType: "experiment", resourceId: faker.string.uuid() })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("an invitation whose invitee has moved it to a new address", () => {
    const SENT_TO = "amara@knust.edu.gh";
    const NOW_AT = "amara@wur.nl";
    const createPath = () => testApp.resolveOrpcPath(contract.users.createInvitation, {});
    const listPath = () => testApp.resolveOrpcPath(contract.users.listInvitations, {});

    /** Invited at SENT_TO; the invitee's account then moved to NOW_AT and was not accepted. */
    async function movedInvitation() {
      const { experiment } = await testApp.createExperiment({
        name: "Leaf Spectra",
        userId: testUserId,
      });
      const sendInvitationEmail = vi
        .spyOn(emailPort, "sendInvitationEmail")
        .mockResolvedValue(success(undefined));
      await testApp
        .post(createPath())
        .withAuth(testUserId)
        .send({ resourceType: "experiment", resourceId: experiment.id, email: SENT_TO })
        .expect(StatusCodes.CREATED);
      const inviteeId = await testApp.createTestUser({ email: NOW_AT });
      const moved = await testApp.module
        .get(UserRepository)
        .moveInvitations(inviteeId, SENT_TO, NOW_AT);
      expect(moved.isSuccess() && moved.value).toEqual({ held: true, moved: 1, retired: 0 });
      return { experimentId: experiment.id, inviteeId, sendInvitationEmail };
    }

    const listFor = (experimentId: string): Promise<SuperTestResponse<Invitation[]>> =>
      testApp
        .get(listPath())
        .withAuth(testUserId)
        .query({ resourceType: "experiment", resourceId: experimentId })
        .expect(StatusCodes.OK);

    it("lists it to its inviter at the address they typed", async () => {
      const { experimentId } = await movedInvitation();

      const response = await listFor(experimentId);

      expect(response.body).toEqual([
        expect.objectContaining({ email: SENT_TO, status: "pending" }),
      ]);
      expect(response.text).not.toContain(NOW_AT);
      expect(response.text).not.toContain("invitedEmail");
    });

    it("keeps the address first typed through a second change", async () => {
      const { experimentId, inviteeId } = await movedInvitation();
      await testApp.database
        .update(users)
        .set({ email: "amara@uu.nl" })
        .where(eq(users.id, inviteeId));
      await testApp.module.get(UserRepository).moveInvitations(inviteeId, NOW_AT, "amara@uu.nl");

      const response = await listFor(experimentId);

      expect(response.body).toEqual([expect.objectContaining({ email: SENT_TO })]);
      expect(response.text).not.toMatch(/amara@(wur|uu)\.nl/);
    });

    it("answers an invitation to the new address with the pending one, at the address typed, sending nothing", async () => {
      const { experimentId, sendInvitationEmail } = await movedInvitation();
      sendInvitationEmail.mockClear();

      const response: SuperTestResponse<Invitation> = await testApp
        .post(createPath())
        .withAuth(testUserId)
        .send({ resourceType: "experiment", resourceId: experimentId, email: NOW_AT })
        .expect(StatusCodes.CREATED);

      expect(response.body).toMatchObject({ email: NOW_AT, status: "pending" });
      expect(response.text).not.toContain(SENT_TO);
      expect(response.text).not.toContain("invitedEmail");
      expect(sendInvitationEmail).not.toHaveBeenCalled();
      const pending = await testApp.database
        .select({ id: invitations.id })
        .from(invitations)
        .where(and(eq(invitations.resourceId, experimentId), eq(invitations.status, "pending")));
      expect(pending).toHaveLength(1);
    });
  });

  describe("revokeInvitation", () => {
    it("should revoke an invitation and return 204", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Controller Revoke Test",
        userId: testUserId,
      });

      vi.spyOn(emailPort, "sendInvitationEmail").mockResolvedValue(success(undefined));

      const createPath = testApp.resolveOrpcPath(contract.users.createInvitation, {});
      const createResponse: SuperTestResponse<Invitation> = await testApp
        .post(createPath)
        .withAuth(testUserId)
        .send({
          resourceType: "experiment",
          resourceId: experiment.id,
          email: "revoke@example.com",
        })
        .expect(StatusCodes.CREATED);

      const invitationId = createResponse.body.id;
      const revokePath = testApp.resolveOrpcPath(contract.users.revokeInvitation, {
        invitationId,
      });

      await testApp.delete(revokePath).withAuth(testUserId).expect(StatusCodes.NO_CONTENT);
    });

    it("should return 404 for non-existent invitation", async () => {
      const revokePath = testApp.resolveOrpcPath(contract.users.revokeInvitation, {
        invitationId: faker.string.uuid(),
      });

      await testApp.delete(revokePath).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
    });

    it("should return 400 when revoking an already-revoked invitation", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Controller Double Revoke",
        userId: testUserId,
      });

      vi.spyOn(emailPort, "sendInvitationEmail").mockResolvedValue(success(undefined));

      const createPath = testApp.resolveOrpcPath(contract.users.createInvitation, {});
      const createResponse: SuperTestResponse<Invitation> = await testApp
        .post(createPath)
        .withAuth(testUserId)
        .send({
          resourceType: "experiment",
          resourceId: experiment.id,
          email: "double-revoke@example.com",
        })
        .expect(StatusCodes.CREATED);

      const invitationId = createResponse.body.id;
      const revokePath = testApp.resolveOrpcPath(contract.users.revokeInvitation, {
        invitationId,
      });

      await testApp.delete(revokePath).withAuth(testUserId).expect(StatusCodes.NO_CONTENT);

      // Second revoke should fail
      await testApp.delete(revokePath).withAuth(testUserId).expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 401 if not authenticated", async () => {
      const revokePath = testApp.resolveOrpcPath(contract.users.revokeInvitation, {
        invitationId: faker.string.uuid(),
      });

      await testApp.delete(revokePath).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });
  });
});
