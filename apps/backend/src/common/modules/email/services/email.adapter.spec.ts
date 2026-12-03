import { TestHarness } from "../../../../test/test-harness";
import { assertFailure, assertSuccess, failure, success } from "../../../utils/fp-utils";
import { EmailAdapter } from "./email.adapter";
import { NotificationsService } from "./notifications/notifications.service";

const FOOTER = {
  categoryLabel: "Requests and invitations",
  settingsUrl: "http://localhost:3000/platform/account/notifications",
  unsubscribeUrl: "http://localhost:3000/unsubscribe?token=signed",
  oneClickUrl: "http://localhost:3020/api/v1/notifications/email/unsubscribe/signed",
};

describe("EmailAdapter", () => {
  const testApp = TestHarness.App;
  let adapter: EmailAdapter;
  let notificationsService: NotificationsService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    adapter = testApp.module.get(EmailAdapter);
    notificationsService = testApp.module.get(NotificationsService);

    // Reset all mocks
    vi.clearAllMocks();
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("sendTransferRequestConfirmation", () => {
    const MOCK_EMAIL = "test@example.com";
    const MOCK_PROJECT_ID_OLD = "project-123";
    const MOCK_PROJECT_URL_OLD = "https://photosynq.org/projects/123";

    it("should successfully delegate to NotificationsService and return success", async () => {
      // Arrange
      const mockResult = success(undefined);
      const notificationSpy = vi
        .spyOn(notificationsService, "sendTransferRequestConfirmation")
        .mockResolvedValue(mockResult);

      // Act
      const result = await adapter.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);

      // Verify the service was called with correct parameters
      expect(notificationSpy).toHaveBeenCalledOnce();
      expect(notificationSpy).toHaveBeenCalledWith(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
        undefined,
      );
    });

    it("should delegate to NotificationsService and return failure when service fails", async () => {
      // Arrange
      const mockError = failure({
        name: "InternalError",
        code: "INTERNAL_ERROR",
        message: "Email service failed",
        statusCode: 500,
      });
      const notificationSpy = vi
        .spyOn(notificationsService, "sendTransferRequestConfirmation")
        .mockResolvedValue(mockError);

      // Act
      const result = await adapter.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.code).toBe("INTERNAL_ERROR");
      expect(result.error.message).toBe("Email service failed");

      // Verify the service was called
      expect(notificationSpy).toHaveBeenCalledOnce();
    });

    it("should handle exceptions from NotificationsService", async () => {
      // Arrange
      const mockError = new Error("Unexpected service error");
      const notificationSpy = vi
        .spyOn(notificationsService, "sendTransferRequestConfirmation")
        .mockRejectedValue(mockError);

      // Act & Assert
      await expect(
        adapter.sendTransferRequestConfirmation(
          MOCK_EMAIL,
          MOCK_PROJECT_ID_OLD,
          MOCK_PROJECT_URL_OLD,
        ),
      ).rejects.toThrow("Unexpected service error");

      // Verify the service was called
      expect(notificationSpy).toHaveBeenCalledOnce();
    });

    it("should pass through all parameters correctly", async () => {
      // Arrange
      const customEmail = "custom@example.com";
      const customProjectIdOld = "custom-project-789";
      const customProjectUrlOld = "https://photosynq.org/projects/789";

      const mockResult = success(undefined);
      const notificationSpy = vi
        .spyOn(notificationsService, "sendTransferRequestConfirmation")
        .mockResolvedValue(mockResult);

      // Act
      await adapter.sendTransferRequestConfirmation(
        customEmail,
        customProjectIdOld,
        customProjectUrlOld,
        FOOTER,
      );

      // Assert
      expect(notificationSpy).toHaveBeenCalledWith(
        customEmail,
        customProjectIdOld,
        customProjectUrlOld,
        FOOTER,
      );
    });
  });

  describe("sendInvitationEmail", () => {
    const MOCK_RESOURCE_ID = "res-123";
    const MOCK_RESOURCE_NAME = "Test Experiment";
    const MOCK_ACTOR = "John Doe";
    // The `role` argument is the display phrase `describeAccess()` builds, not a role
    // token — the real caller never passes one.
    const MOCK_ACCESS_PHRASE = "a contributor who can view and add data";

    const invitation = {
      resourceType: "experiment",
      resourceId: MOCK_RESOURCE_ID,
      resourceName: MOCK_RESOURCE_NAME,
      actor: MOCK_ACTOR,
      role: MOCK_ACCESS_PHRASE,
      email: "invite@example.com",
    } as const;

    it("should send an email and return success", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendAccessGrantedNotification")
        .mockResolvedValue(success(undefined));

      const result = await adapter.sendInvitationEmail(invitation);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledOnce();
      expect(notificationSpy).toHaveBeenCalledWith(invitation);
    });

    it("should return failure when the service fails", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendAccessGrantedNotification")
        .mockResolvedValue(
          failure({
            name: "InternalError",
            code: "INTERNAL_ERROR",
            message: "Email service failed",
            statusCode: 500,
          }),
        );

      const result = await adapter.sendInvitationEmail(invitation);

      assertFailure(result);
      expect(result.error.code).toBe("INTERNAL_ERROR");
      expect(result.error.message).toBe("Email service failed");
      expect(notificationSpy).toHaveBeenCalledOnce();
    });

    it("should propagate an exception from the service", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendAccessGrantedNotification")
        .mockRejectedValue(new Error("Unexpected service error"));

      await expect(adapter.sendInvitationEmail(invitation)).rejects.toThrow(
        "Unexpected service error",
      );
      expect(notificationSpy).toHaveBeenCalledOnce();
    });
  });

  describe("sendProjectTransferComplete", () => {
    const MOCK_EMAIL = "test@example.com";
    const MOCK_EXPERIMENT_ID = "exp-456";
    const MOCK_EXPERIMENT_NAME = "Transferred Experiment";

    it("should successfully delegate to NotificationsService and return success", async () => {
      // Arrange
      const mockResult = success(undefined);
      const notificationSpy = vi
        .spyOn(notificationsService, "sendProjectTransferComplete")
        .mockResolvedValue(mockResult);

      // Act
      const result = await adapter.sendProjectTransferComplete(
        MOCK_EMAIL,
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
      );

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);

      // Verify the service was called with correct parameters
      expect(notificationSpy).toHaveBeenCalledOnce();
      expect(notificationSpy).toHaveBeenCalledWith(
        MOCK_EMAIL,
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        undefined,
      );
    });

    it("should delegate to NotificationsService and return failure when service fails", async () => {
      // Arrange
      const mockError = failure({
        name: "InternalError",
        code: "INTERNAL_ERROR",
        message: "Email service failed",
        statusCode: 500,
      });
      const notificationSpy = vi
        .spyOn(notificationsService, "sendProjectTransferComplete")
        .mockResolvedValue(mockError);

      // Act
      const result = await adapter.sendProjectTransferComplete(
        MOCK_EMAIL,
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.code).toBe("INTERNAL_ERROR");
      expect(result.error.message).toBe("Email service failed");

      // Verify the service was called
      expect(notificationSpy).toHaveBeenCalledOnce();
    });

    it("should handle exceptions from NotificationsService", async () => {
      // Arrange
      const mockError = new Error("Unexpected service error");
      const notificationSpy = vi
        .spyOn(notificationsService, "sendProjectTransferComplete")
        .mockRejectedValue(mockError);

      // Act & Assert
      await expect(
        adapter.sendProjectTransferComplete(MOCK_EMAIL, MOCK_EXPERIMENT_ID, MOCK_EXPERIMENT_NAME),
      ).rejects.toThrow("Unexpected service error");

      // Verify the service was called
      expect(notificationSpy).toHaveBeenCalledOnce();
    });

    it("should pass through all parameters correctly", async () => {
      // Arrange
      const customEmail = "custom@example.com";
      const customExperimentId = "custom-exp-789";
      const customExperimentName = "Custom Experiment";

      const mockResult = success(undefined);
      const notificationSpy = vi
        .spyOn(notificationsService, "sendProjectTransferComplete")
        .mockResolvedValue(mockResult);

      // Act
      await adapter.sendProjectTransferComplete(
        customEmail,
        customExperimentId,
        customExperimentName,
        FOOTER,
      );

      // Assert
      expect(notificationSpy).toHaveBeenCalledWith(
        customEmail,
        customExperimentId,
        customExperimentName,
        FOOTER,
      );
    });
  });

  describe("sendOrganizationInvitationNotification", () => {
    it("delegates to NotificationsService with every argument in order", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendOrganizationInvitationNotification")
        .mockResolvedValue(success(undefined));

      const result = await adapter.sendOrganizationInvitationNotification(
        "org-123",
        "Photosynthesis Lab",
        "Ada Lovelace",
        "member",
        "invitee@example.com",
        FOOTER,
      );

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(
        "org-123",
        "Photosynthesis Lab",
        "Ada Lovelace",
        "member",
        "invitee@example.com",
        FOOTER,
      );
    });
  });

  describe("sendResourceDeletedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendResourceDeletedNotification")
        .mockResolvedValue(success(undefined));
      const input = {
        resourceType: "device_group" as const,
        resourceName: "North Field Sensors",
        actor: "Ada Lovelace",
        email: "member@example.com",
        unsubscribe: FOOTER,
      };

      const result = await adapter.sendResourceDeletedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendOrganizationRoleChangedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendOrganizationRoleChangedNotification")
        .mockResolvedValue(success(undefined));
      const input = {
        organizationId: "org-123",
        organizationName: "Photosynthesis Lab",
        actor: "Ada Lovelace",
        role: "an admin of",
        email: "member@example.com",
        unsubscribe: FOOTER,
      };

      const result = await adapter.sendOrganizationRoleChangedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendOrganizationMembershipRemovedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendOrganizationMembershipRemovedNotification")
        .mockResolvedValue(success(undefined));
      const input = {
        organizationName: "Photosynthesis Lab",
        actor: "Ada Lovelace",
        email: "member@example.com",
        unsubscribe: FOOTER,
      };

      const result = await adapter.sendOrganizationMembershipRemovedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendExperimentMadePublicNotification", () => {
    it("delegates to NotificationsService with every argument in order", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendExperimentMadePublicNotification")
        .mockResolvedValue(success(undefined));

      const result = await adapter.sendExperimentMadePublicNotification(
        "exp-123",
        "Leaf Area Index",
        "admin@example.com",
        FOOTER,
      );

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(
        "exp-123",
        "Leaf Area Index",
        "admin@example.com",
        FOOTER,
      );
    });
  });

  describe("the calibration methods", () => {
    it.each([
      "sendCalibrationRunAwaitingApprovalNotification",
      "sendCalibrationRunApprovedNotification",
      "sendCalibrationRunRejectedNotification",
    ] as const)("%s forwards the input with its footer unchanged", async (method) => {
      const notificationSpy = vi
        .spyOn(notificationsService, method)
        .mockResolvedValue(success(undefined));
      const input = {
        deviceId: "device-123",
        deviceName: "Greenhouse 3 MiniPAR",
        definitionName: "PAR sweep",
        actor: "Ada Lovelace",
        email: "manager@example.com",
        unsubscribe: FOOTER,
      };

      const result = await adapter[method](input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("the join request and organization request methods", () => {
    it("forward the footer after every other argument", async () => {
      const spies = {
        submitted: vi
          .spyOn(notificationsService, "sendJoinRequestSubmittedNotification")
          .mockResolvedValue(success(undefined)),
        rejected: vi
          .spyOn(notificationsService, "sendJoinRequestRejectedNotification")
          .mockResolvedValue(success(undefined)),
        orgSubmitted: vi
          .spyOn(notificationsService, "sendOrganizationJoinRequestSubmittedNotification")
          .mockResolvedValue(success(undefined)),
        orgApproved: vi
          .spyOn(notificationsService, "sendOrganizationJoinRequestApprovedNotification")
          .mockResolvedValue(success(undefined)),
        orgRejected: vi
          .spyOn(notificationsService, "sendOrganizationJoinRequestRejectedNotification")
          .mockResolvedValue(success(undefined)),
        accessGranted: vi
          .spyOn(notificationsService, "sendAccessGrantedNotification")
          .mockResolvedValue(success(undefined)),
      };
      const access = {
        resourceType: "experiment" as const,
        resourceId: "exp-123",
        resourceName: "Leaf Area Index",
        actor: "Ada Lovelace",
        role: "a member who can view",
        email: "member@example.com",
        unsubscribe: FOOTER,
      };

      await adapter.sendJoinRequestSubmittedNotification(
        "exp-123",
        "Leaf Area Index",
        "Ada Lovelace",
        "admin@example.com",
        "Hello",
        FOOTER,
      );
      await adapter.sendJoinRequestRejectedNotification(
        "exp-123",
        "Leaf Area Index",
        "requester@example.com",
        FOOTER,
      );
      await adapter.sendOrganizationJoinRequestSubmittedNotification(
        "org-123",
        "Photosynthesis Lab",
        "Ada Lovelace",
        "admin@example.com",
        "Hello",
        FOOTER,
      );
      await adapter.sendOrganizationJoinRequestApprovedNotification(
        "org-123",
        "Photosynthesis Lab",
        "requester@example.com",
        FOOTER,
      );
      await adapter.sendOrganizationJoinRequestRejectedNotification(
        "org-123",
        "Photosynthesis Lab",
        "requester@example.com",
        FOOTER,
      );
      await adapter.sendAccessGrantedNotification(access);

      expect(spies.submitted).toHaveBeenCalledExactlyOnceWith(
        "exp-123",
        "Leaf Area Index",
        "Ada Lovelace",
        "admin@example.com",
        "Hello",
        FOOTER,
      );
      expect(spies.rejected).toHaveBeenCalledExactlyOnceWith(
        "exp-123",
        "Leaf Area Index",
        "requester@example.com",
        FOOTER,
      );
      expect(spies.orgSubmitted).toHaveBeenCalledExactlyOnceWith(
        "org-123",
        "Photosynthesis Lab",
        "Ada Lovelace",
        "admin@example.com",
        "Hello",
        FOOTER,
      );
      expect(spies.orgApproved).toHaveBeenCalledExactlyOnceWith(
        "org-123",
        "Photosynthesis Lab",
        "requester@example.com",
        FOOTER,
      );
      expect(spies.orgRejected).toHaveBeenCalledExactlyOnceWith(
        "org-123",
        "Photosynthesis Lab",
        "requester@example.com",
        FOOTER,
      );
      expect(spies.accessGranted).toHaveBeenCalledExactlyOnceWith(access);
    });
  });

  describe("sendApiKeyCreatedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendApiKeyCreatedNotification")
        .mockResolvedValue(success(undefined));
      const input = { keyName: "Field laptop", email: "owner@example.com" };

      const result = await adapter.sendApiKeyCreatedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendPasskeyAddedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendPasskeyAddedNotification")
        .mockResolvedValue(success(undefined));
      const input = { passkeyName: "Google Password Manager", email: "owner@example.com" };

      const result = await adapter.sendPasskeyAddedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendEmailAddressChangedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendEmailAddressChangedNotification")
        .mockResolvedValue(success(undefined));
      const input = { email: "previous@example.com" };

      const result = await adapter.sendEmailAddressChangedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendAppConnectionNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendAppConnectionNotification")
        .mockResolvedValue(success(undefined));
      const input = {
        type: "app_connected",
        appName: "Research Notebook",
        connectedAt: "2026-12-02T09:30:00.000Z",
        readAccess: "true",
        email: "owner@example.com",
      } as const;

      const result = await adapter.sendAppConnectionNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("the calibration run notifications", () => {
    it.each([
      "sendCalibrationRunAwaitingApprovalNotification",
      "sendCalibrationRunApprovedNotification",
      "sendCalibrationRunRejectedNotification",
    ] as const)("%s delegates to NotificationsService with the input unchanged", async (method) => {
      const notificationSpy = vi
        .spyOn(notificationsService, method)
        .mockResolvedValue(success(undefined));
      const input = {
        deviceId: "device-123",
        deviceName: "Greenhouse 3 MiniPAR",
        definitionName: "PAR sweep",
        actor: "Ada Lovelace",
        email: "requester@example.com",
      };

      const result = await adapter[method](input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendDataUploadCompletedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendDataUploadCompletedNotification")
        .mockResolvedValue(success(undefined));
      const input = {
        experimentId: "exp-123",
        experimentName: "Drought trial",
        email: "uploader@example.com",
      };

      const result = await adapter.sendDataUploadCompletedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendDataUploadPartlyCompletedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendDataUploadPartlyCompletedNotification")
        .mockResolvedValue(success(undefined));
      const input = {
        experimentId: "exp-123",
        experimentName: "Drought trial",
        skippedCount: "2",
        skippedFiles: "broken.csv — could not be read\nempty.csv — no rows",
        email: "uploader@example.com",
      };

      const result = await adapter.sendDataUploadPartlyCompletedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendDataExportReadyNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendDataExportReadyNotification")
        .mockResolvedValue(success(undefined));
      const input = {
        experimentId: "exp-123",
        experimentName: "Drought trial",
        format: "csv",
        email: "exporter@example.com",
      };

      const result = await adapter.sendDataExportReadyNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendDataExportFailedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendDataExportFailedNotification")
        .mockResolvedValue(success(undefined));
      const input = {
        experimentId: "exp-123",
        experimentName: "Drought trial",
        email: "exporter@example.com",
      };

      const result = await adapter.sendDataExportFailedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });

  describe("sendDataUploadFailedNotification", () => {
    it("delegates to NotificationsService with the input unchanged", async () => {
      const notificationSpy = vi
        .spyOn(notificationsService, "sendDataUploadFailedNotification")
        .mockResolvedValue(success(undefined));
      const input = {
        experimentId: "exp-123",
        experimentName: "Drought trial",
        tableName: "leaf_traits",
        email: "uploader@example.com",
      };

      const result = await adapter.sendDataUploadFailedNotification(input);

      assertSuccess(result);
      expect(notificationSpy).toHaveBeenCalledExactlyOnceWith(input);
    });
  });
});
