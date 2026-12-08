/* eslint-disable @typescript-eslint/unbound-method */
import { Logger } from "@nestjs/common";

import { eq, notifications, users } from "@repo/database";

import { DatabricksAdapter } from "../../../../../common/modules/databricks/databricks.adapter";
import { EmailAdapter } from "../../../../../common/modules/email/services/email.adapter";
import {
  assertFailure,
  assertSuccess,
  failure,
  success,
  AppError,
} from "../../../../../common/utils/fp-utils";
import { NotificationDeliveryRepository } from "../../../../../notifications/core/repositories/notification-delivery.repository";
import { NotificationRepository } from "../../../../../notifications/core/repositories/notification.repository";
import { queuedDeliveriesFor } from "../../../../../test/notification-deliveries";
import { TestHarness } from "../../../../../test/test-harness";
import { CreateTransferRequestUseCase } from "./create-transfer-request";

describe("CreateTransferRequest", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let testUserEmail: string;
  let useCase: CreateTransferRequestUseCase;
  let databricksAdapter: DatabricksAdapter;
  let emailAdapter: EmailAdapter;

  const input = {
    projectIdOld: "12345",
    projectUrlOld: "https://photosynq.org/projects/12345",
  };

  const notificationsFor = (userId: string) =>
    testApp.database.select().from(notifications).where(eq(notifications.recipientId, userId));

  const deliveriesFor = (userId: string) => queuedDeliveriesFor(testApp.database, userId);

  // findExistingRequest finds nothing, then createTransferRequest inserts a row.
  const mockCreatePath = () =>
    vi
      .spyOn(databricksAdapter, "executeSqlQuery")
      .mockResolvedValueOnce(success({ columns: [], rows: [], totalRows: 0, truncated: false }))
      .mockResolvedValueOnce(success({ columns: [], rows: [], totalRows: 1, truncated: false }));

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserEmail = "test@example.com";
    testUserId = await testApp.createTestUser({ email: testUserEmail });

    useCase = testApp.module.get(CreateTransferRequestUseCase);
    databricksAdapter = testApp.module.get(DatabricksAdapter);
    emailAdapter = testApp.module.get(EmailAdapter);
    vi.spyOn(emailAdapter, "sendTransferRequestConfirmation").mockResolvedValue(success(undefined));
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("should create a transfer request and notify the requester", async () => {
    mockCreatePath();

    // Act
    const result = await useCase.execute(testUserId, input);

    // Assert
    expect(result.isSuccess()).toBe(true);
    assertSuccess(result);
    expect(result.value).toMatchObject({
      userId: testUserId,
      userEmail: testUserEmail,
      sourcePlatform: "photosynq",
      projectIdOld: input.projectIdOld,
      projectUrlOld: input.projectUrlOld,
      status: "pending",
    });
    expect(result.value.requestId).toBeDefined();
    expect(result.value.requestedAt).toBeInstanceOf(Date);

    const rows = await notificationsFor(testUserId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "project_transfer_requested",
      actorId: null,
      resourceType: null,
      resourceId: null,
      params: { projectId: input.projectIdOld, projectUrl: input.projectUrlOld },
    });

    expect(await deliveriesFor(testUserId)).toMatchObject([
      { type: "project_transfer_requested", channel: "email", status: "pending" },
    ]);
    expect(emailAdapter.sendTransferRequestConfirmation).not.toHaveBeenCalled();
  });

  it.each([
    ["an account whose email is empty", () => testApp.createTestUser({ email: "" })],
    ["no account", () => Promise.resolve("2f6a1c0e-8d1b-4f7e-9c3a-5b2d7e8f9a10")],
  ])("should return bad request error for %s", async (_case, requester) => {
    const warn = vi.spyOn(Logger.prototype, "warn");

    const result = await useCase.execute(await requester(), input);

    assertFailure(result);
    expect(result.error.code).toBe("BAD_REQUEST");
    expect(result.error.message).toContain("User account does not have an email address");
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "User does not have an email address" }),
    );
  });

  it("stores the account's address, read from the database", async () => {
    await testApp.database
      .update(users)
      .set({ email: "amara@wur.nl" })
      .where(eq(users.id, testUserId));
    mockCreatePath();

    const result = await useCase.execute(testUserId, input);

    assertSuccess(result);
    expect(result.value.userEmail).toBe("amara@wur.nl");
  });

  it("should return forbidden error when transfer request already exists", async () => {
    // Mock Databricks to return existing request
    vi.spyOn(databricksAdapter, "executeSqlQuery").mockResolvedValueOnce(
      success({
        columns: [
          { name: "request_id", position: 0, type_name: "STRING", type_text: "STRING" },
          { name: "user_id", position: 1, type_name: "STRING", type_text: "STRING" },
          { name: "user_email", position: 2, type_name: "STRING", type_text: "STRING" },
          { name: "source_platform", position: 3, type_name: "STRING", type_text: "STRING" },
          { name: "project_id_old", position: 4, type_name: "STRING", type_text: "STRING" },
          { name: "project_url_old", position: 5, type_name: "STRING", type_text: "STRING" },
          { name: "status", position: 6, type_name: "STRING", type_text: "STRING" },
          { name: "requested_at", position: 7, type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
        ],
        rows: [
          [
            "existing-request-id",
            testUserId,
            testUserEmail,
            "photosynq",
            input.projectIdOld,
            input.projectUrlOld,
            "pending",
            new Date().toISOString(),
          ],
        ],
        totalRows: 1,
        truncated: false,
      }),
    );

    // Act
    const result = await useCase.execute(testUserId, input);

    // Assert
    expect(result.isFailure()).toBe(true);
    assertFailure(result);
    expect(result.error.code).toBe("FORBIDDEN");
    expect(result.error.message).toContain("You already have a transfer request for this project");
    expect(result.error.message).toContain("Status: pending");
    expect(await notificationsFor(testUserId)).toHaveLength(0);
    expect(await deliveriesFor(testUserId)).toHaveLength(0);
  });

  it("should succeed even if the email cannot be queued", async () => {
    mockCreatePath();
    vi.spyOn(testApp.module.get(NotificationDeliveryRepository), "insertMany").mockResolvedValue(
      failure(AppError.internal("Database unavailable")),
    );

    // Act
    const result = await useCase.execute(testUserId, input);

    // Assert - the transfer request stands; the telling is all-or-nothing, so a
    // delivery that could not be written takes its notification row with it.
    expect(result.isSuccess()).toBe(true);
    assertSuccess(result);
    expect(result.value.status).toBe("pending");
    expect(await notificationsFor(testUserId)).toHaveLength(0);
    expect(await deliveriesFor(testUserId)).toHaveLength(0);
  });

  it("should return internal error when repository fails to create request", async () => {
    vi.spyOn(databricksAdapter, "executeSqlQuery")
      .mockResolvedValueOnce(
        // findExistingRequest - no existing request
        success({ columns: [], rows: [], totalRows: 0, truncated: false }),
      )
      .mockResolvedValueOnce(
        // createTransferRequest - failure
        failure(AppError.internal("Database error")),
      );

    // Act
    const result = await useCase.execute(testUserId, input);

    // Assert
    expect(result.isFailure()).toBe(true);
    assertFailure(result);
    expect(result.error.code).toBe("INTERNAL_ERROR");
    expect(await notificationsFor(testUserId)).toHaveLength(0);
  });

  it("should return internal error when checking for existing request fails", async () => {
    vi.spyOn(databricksAdapter, "executeSqlQuery").mockResolvedValueOnce(
      failure(AppError.internal("Database connection failed")),
    );

    // Act
    const result = await useCase.execute(testUserId, input);

    // Assert
    expect(result.isFailure()).toBe(true);
    assertFailure(result);
    expect(result.error.code).toBe("INTERNAL_ERROR");
  });

  it("should store the notification but queue no email when the stored identifier is not an email address", async () => {
    const orcidId = "0000-0002-1825-0097"; // Example ORCID ID (not an email)
    // Dispatch reads the address from `users.email`, so the ORCID id has to be what
    // this requester is stored with for the withheld email to mean anything.
    const orcidUserId = await testApp.createTestUser({ email: orcidId });
    mockCreatePath();

    // Act
    const result = await useCase.execute(orcidUserId, input);

    // Assert - request should still be created successfully
    expect(result.isSuccess()).toBe(true);
    assertSuccess(result);
    expect(result.value).toMatchObject({
      userId: orcidUserId,
      userEmail: orcidId,
      sourcePlatform: "photosynq",
      projectIdOld: input.projectIdOld,
      projectUrlOld: input.projectUrlOld,
      status: "pending",
    });
    expect(await notificationsFor(orcidUserId)).toHaveLength(1);
    expect(await deliveriesFor(orcidUserId)).toHaveLength(0);
  });

  it("should still return the request when the notification cannot be stored", async () => {
    mockCreatePath();
    vi.spyOn(testApp.module.get(NotificationRepository), "insertMany").mockResolvedValue(
      failure(AppError.internal("notifications unavailable")),
    );

    // Act
    const result = await useCase.execute(testUserId, input);

    // Assert
    expect(result.isSuccess()).toBe(true);
    assertSuccess(result);
    expect(result.value.status).toBe("pending");
    expect(await deliveriesFor(testUserId)).toHaveLength(0);
  });

  it("should store the notification but queue no email when project transfers are switched off", async () => {
    assertSuccess(
      await testApp.module
        .get(NotificationRepository)
        .upsertPreference(testUserId, "project_transfers", "email", false),
    );
    mockCreatePath();

    // Act
    const result = await useCase.execute(testUserId, input);

    // Assert
    assertSuccess(result);
    expect(await notificationsFor(testUserId)).toHaveLength(1);
    expect(await deliveriesFor(testUserId)).toHaveLength(0);
  });
});
