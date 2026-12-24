import { Logger } from "@nestjs/common";
import { inspect } from "node:util";
import type { SendMailOptions } from "nodemailer";
import type { MockInstance } from "vitest";

import {
  ATTEMPT_DEADLINE_MS,
  LEASE_MS,
} from "../../../../../notifications/application/services/notification-outbox.worker";
import { TestHarness } from "../../../../../test/test-harness";
import { ErrorCodes } from "../../../../utils/error-codes";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import type { Result } from "../../../../utils/fp-utils";
import {
  MAIL_TRANSPORT_TIMEOUTS_MS,
  NotificationsService,
  mailTransportOptions,
} from "./notifications.service";

function spyOnProtected(instance: object, method: string): MockInstance {
  return vi.spyOn(instance as unknown as Record<string, unknown>, method as never);
}

// Test constants
const MOCK_EXPERIMENT_ID = "exp-123";
const MOCK_EXPERIMENT_NAME = "Test Experiment";
const MOCK_ACTOR = "John Doe";
const MOCK_EMAIL = "test@example.com";
const MOCK_HTML_CONTENT = "<html><body>Test email</body></html>";
const MOCK_TEXT_CONTENT = "Test email";

describe("NotificationsService", () => {
  const testApp = TestHarness.App;
  let service: NotificationsService;

  // Spy references - recreated fresh in each beforeEach
  let mockCreateTransport: MockInstance;
  let mockRenderAccessGrantedNotification: MockInstance;
  let mockRenderTransferRequestConfirmation: MockInstance;
  let mockRenderProjectTransferComplete: MockInstance;
  let mockRenderJoinRequestSubmittedEmail: MockInstance;
  let mockRenderJoinRequestRejectedEmail: MockInstance;
  let mockRenderOrganizationInvitationEmail: MockInstance;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    service = testApp.module.get(NotificationsService);

    // Create fresh spies on the protected wrapper methods
    mockCreateTransport = spyOnProtected(service, "createMailTransport");
    mockRenderAccessGrantedNotification = spyOnProtected(
      service,
      "renderAccessGrantedNotificationEmail",
    ).mockResolvedValue({
      html: MOCK_HTML_CONTENT,
      text: MOCK_TEXT_CONTENT,
    });
    mockRenderTransferRequestConfirmation = spyOnProtected(
      service,
      "renderTransferRequestConfirmationEmail",
    ).mockResolvedValue({
      html: MOCK_HTML_CONTENT,
      text: MOCK_TEXT_CONTENT,
    });
    mockRenderProjectTransferComplete = spyOnProtected(
      service,
      "renderProjectTransferCompleteEmail",
    ).mockResolvedValue({
      html: MOCK_HTML_CONTENT,
      text: MOCK_TEXT_CONTENT,
    });
    mockRenderJoinRequestSubmittedEmail = spyOnProtected(
      service,
      "renderJoinRequestSubmittedEmail",
    ).mockResolvedValue({
      html: MOCK_HTML_CONTENT,
      text: MOCK_TEXT_CONTENT,
    });
    mockRenderJoinRequestRejectedEmail = spyOnProtected(
      service,
      "renderJoinRequestRejectedEmail",
    ).mockResolvedValue({
      html: MOCK_HTML_CONTENT,
      text: MOCK_TEXT_CONTENT,
    });
    mockRenderOrganizationInvitationEmail = spyOnProtected(
      service,
      "renderOrganizationInvitationEmail",
    ).mockResolvedValue({
      html: MOCK_HTML_CONTENT,
      text: MOCK_TEXT_CONTENT,
    });
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("sendAccessGrantedNotification", () => {
    const MOCK_RESOURCE_ID = "res-123";
    const MOCK_RESOURCE_NAME = "Leaf Area Index";

    function acceptingTransport() {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });
      return mockSendMail;
    }

    it("renders the generic access template and links to the resource's page", async () => {
      const mockSendMail = acceptingTransport();

      const result = await service.sendAccessGrantedNotification({
        resourceType: "experiment",
        resourceId: MOCK_RESOURCE_ID,
        resourceName: MOCK_RESOURCE_NAME,
        actor: MOCK_ACTOR,
        role: "a contributor who can view and add data",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockCreateTransport).toHaveBeenCalledWith("smtp://localhost:1025");
      expect(mockRenderAccessGrantedNotification).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        resourceKind: "experiment",
        resourceName: MOCK_RESOURCE_NAME,
        resourceUrl: `http://localhost:3000/platform/experiments/${MOCK_RESOURCE_ID}`,
        actor: MOCK_ACTOR,
        role: "a contributor who can view and add data",
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: `Access to ${MOCK_RESOURCE_NAME} on the openJII Platform`,
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("links a device group to its nested page and carries the non-experiment wording", async () => {
      acceptingTransport();

      const result = await service.sendAccessGrantedNotification({
        resourceType: "device_group",
        resourceId: MOCK_RESOURCE_ID,
        resourceName: "Greenhouse sensors",
        actor: MOCK_ACTOR,
        role: "a collaborator who can view",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRenderAccessGrantedNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          resourceKind: "device group",
          resourceUrl: `http://localhost:3000/platform/devices/groups/${MOCK_RESOURCE_ID}`,
          role: "a collaborator who can view",
        }),
      );
    });

    it("links a calibration definition to the calibrations page", async () => {
      acceptingTransport();

      const result = await service.sendAccessGrantedNotification({
        resourceType: "calibration_definition",
        resourceId: MOCK_RESOURCE_ID,
        resourceName: "SPAD baseline",
        actor: MOCK_ACTOR,
        role: "a collaborator who can edit",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRenderAccessGrantedNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          resourceKind: "calibration definition",
          resourceUrl: `http://localhost:3000/platform/calibrations/${MOCK_RESOURCE_ID}`,
        }),
      );
    });

    it("treats a rejected address as a failure", async () => {
      mockCreateTransport.mockReturnValue({
        sendMail: vi.fn().mockReturnValue({
          messageId: "test-message-id",
          accepted: [],
          rejected: [MOCK_EMAIL],
          pending: [],
        }),
      });

      const result = await service.sendAccessGrantedNotification({
        resourceType: "workbook",
        resourceId: MOCK_RESOURCE_ID,
        resourceName: MOCK_RESOURCE_NAME,
        actor: MOCK_ACTOR,
        role: "a collaborator who can view",
        email: MOCK_EMAIL,
      });

      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    /** A transport that fails the way nodemailer does: an `Error` carrying its `code`. */
    const failingWith = (message: string, fields: Record<string, unknown>) => ({
      sendMail: vi.fn().mockImplementation(() => {
        throw Object.assign(new Error(message), fields);
      }),
    });

    const share = () =>
      service.sendAccessGrantedNotification({
        resourceType: "macro",
        resourceId: MOCK_RESOURCE_ID,
        resourceName: MOCK_RESOURCE_NAME,
        actor: MOCK_ACTOR,
        role: "a collaborator who can edit",
        email: MOCK_EMAIL,
      });

    it("names a relay it could not reach, so a caller can wait out the outage", async () => {
      mockCreateTransport.mockReturnValue(
        failingWith("connect ECONNREFUSED 127.0.0.1:1025", { code: "ECONNECTION" }),
      );

      const result = await share();

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.EMAIL_RELAY_UNREACHABLE);
      expect(result.error.message).toBe("Failed to send email: ECONNECTION");
    });

    it("does not call a relay that answered and refused the message unreachable", async () => {
      // The relay was reached and said no: a counted failure, not an outage.
      mockCreateTransport.mockReturnValue(
        failingWith("Can't send mail - all recipients were rejected: 550 5.1.1 unknown user", {
          code: "EENVELOPE",
          responseCode: 550,
        }),
      );

      const result = await share();

      assertFailure(result);
      expect(result.error.code).not.toBe(ErrorCodes.EMAIL_RELAY_UNREACHABLE);
    });

    it("logs an unreachable relay as a warning, not an error", async () => {
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const error = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      mockCreateTransport.mockReturnValue(
        failingWith("connect ECONNREFUSED 127.0.0.1:1025", { code: "ECONNECTION" }),
      );

      await share();

      // Every send during an outage fails the same way; none of them is an error.
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ operation: "sendAccessGrantedNotification" }),
      );
      expect(error).not.toHaveBeenCalled();
    });

    it("logs a refused message as an error", async () => {
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const error = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      mockCreateTransport.mockReturnValue(
        failingWith("Can't send mail - all recipients were rejected: 550 5.1.1 unknown user", {
          code: "EENVELOPE",
          responseCode: 550,
        }),
      );

      await share();

      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: "sendAccessGrantedNotification",
          errorCode: ErrorCodes.EMAIL_SEND_FAILED,
        }),
      );
      expect(warn).not.toHaveBeenCalled();
    });

    it("reports a failed send as a failure rather than throwing", async () => {
      mockCreateTransport.mockReturnValue({
        sendMail: vi.fn().mockImplementation(() => {
          throw new Error("SMTP connection failed");
        }),
      });

      const result = await service.sendAccessGrantedNotification({
        resourceType: "macro",
        resourceId: MOCK_RESOURCE_ID,
        resourceName: MOCK_RESOURCE_NAME,
        actor: MOCK_ACTOR,
        role: "a collaborator who can edit",
        email: MOCK_EMAIL,
      });

      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: SMTP connection failed");
    });
  });

  describe("sendResourceDeletedNotification", () => {
    let mockRenderResourceDeletedNotification: MockInstance;

    beforeEach(() => {
      mockRenderResourceDeletedNotification = spyOnProtected(
        service,
        "renderResourceDeletedNotificationEmail",
      ).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("renders the deletion template with the kind label and sends it to the address", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendResourceDeletedNotification({
        resourceType: "device_group",
        resourceName: "Greenhouse sensors",
        actor: MOCK_ACTOR,
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRenderResourceDeletedNotification).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        resourceKind: "device group",
        resourceName: "Greenhouse sensors",
        actor: MOCK_ACTOR,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: "Greenhouse sensors was deleted on the openJII Platform",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("treats a rejected address as a failure", async () => {
      mockCreateTransport.mockReturnValue({
        sendMail: vi.fn().mockReturnValue({
          messageId: "test-message-id",
          accepted: [],
          rejected: [MOCK_EMAIL],
          pending: [],
        }),
      });

      const result = await service.sendResourceDeletedNotification({
        resourceType: "protocol",
        resourceName: "Leaf Area Index",
        actor: MOCK_ACTOR,
        email: MOCK_EMAIL,
      });

      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });
  });

  describe("sendExperimentMadePublicNotification", () => {
    let mockRenderExperimentMadePublicNotification: MockInstance;

    beforeEach(() => {
      mockRenderExperimentMadePublicNotification = spyOnProtected(
        service,
        "renderExperimentMadePublicNotificationEmail",
      ).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("renders the made-public template with the experiment link and sends it to the address", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendExperimentMadePublicNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_EMAIL,
      );

      assertSuccess(result);
      expect(mockRenderExperimentMadePublicNotification).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        experimentName: MOCK_EXPERIMENT_NAME,
        experimentUrl: `http://localhost:3000/platform/experiments/${MOCK_EXPERIMENT_ID}`,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: `${MOCK_EXPERIMENT_NAME} is now public on the openJII Platform`,
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("treats a rejected address as a failure", async () => {
      mockCreateTransport.mockReturnValue({
        sendMail: vi.fn().mockReturnValue({
          messageId: "test-message-id",
          accepted: [],
          rejected: [MOCK_EMAIL],
          pending: [],
        }),
      });

      const result = await service.sendExperimentMadePublicNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_EMAIL,
      );

      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });
  });

  describe("the calibration run notifications", () => {
    const MOCK_DEVICE_ID = "device-123";
    const input = {
      deviceId: MOCK_DEVICE_ID,
      deviceName: "Greenhouse 3 MiniPAR",
      definitionName: "PAR sweep",
      actor: MOCK_ACTOR,
      email: MOCK_EMAIL,
    };

    it.each([
      [
        "sendCalibrationRunAwaitingApprovalNotification",
        "renderCalibrationRunAwaitingApprovalNotificationEmail",
        "A PAR sweep calibration of Greenhouse 3 MiniPAR is waiting for approval",
      ],
      [
        "sendCalibrationRunApprovedNotification",
        "renderCalibrationRunApprovedNotificationEmail",
        "Your PAR sweep calibration of Greenhouse 3 MiniPAR was approved",
      ],
      [
        "sendCalibrationRunRejectedNotification",
        "renderCalibrationRunRejectedNotificationEmail",
        "Your PAR sweep calibration of Greenhouse 3 MiniPAR was rejected",
      ],
    ] as const)(
      "%s renders its template with the calibration link and sends it to the address",
      async (method, seam, subject) => {
        const mockRender = spyOnProtected(service, seam).mockResolvedValue({
          html: MOCK_HTML_CONTENT,
          text: MOCK_TEXT_CONTENT,
        });
        const mockSendMail = vi.fn().mockReturnValue({
          messageId: "test-message-id",
          accepted: [MOCK_EMAIL],
          rejected: [],
          pending: [],
        });
        mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

        const result = await service[method](input);

        assertSuccess(result);
        expect(mockRender).toHaveBeenCalledWith({
          host: "localhost:3000",
          baseUrl: "http://localhost:3000",
          deviceName: "Greenhouse 3 MiniPAR",
          definitionName: "PAR sweep",
          actor: MOCK_ACTOR,
          calibrationUrl: `http://localhost:3000/platform/devices/${MOCK_DEVICE_ID}/calibration`,
        });
        expect(mockSendMail).toHaveBeenCalledWith({
          to: MOCK_EMAIL,
          from: { name: "openJII", address: "noreply@localhost" },
          subject,
          html: MOCK_HTML_CONTENT,
          text: MOCK_TEXT_CONTENT,
        });
      },
    );

    // A manager who cannot open the calibration still has to approve the run, so the
    // email reaches them without the calibration's name.
    it("sends the waiting run without a name to a manager who cannot open the calibration", async () => {
      const mockRender = spyOnProtected(
        service,
        "renderCalibrationRunAwaitingApprovalNotificationEmail",
      ).mockResolvedValue({ html: MOCK_HTML_CONTENT, text: MOCK_TEXT_CONTENT });
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });
      const { definitionName: _name, ...nameless } = input;

      const result = await service.sendCalibrationRunAwaitingApprovalNotification(nameless);

      assertSuccess(result);
      expect(mockRender).toHaveBeenCalledTimes(1);
      const anyName: unknown = expect.any(String);
      expect(mockRender).not.toHaveBeenCalledWith(
        expect.objectContaining({ definitionName: anyName }),
      );
      expect(mockSendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: "A calibration of Greenhouse 3 MiniPAR is waiting for approval",
        }),
      );
    });

    it.each([
      [
        "sendCalibrationRunAwaitingApprovalNotification",
        "renderCalibrationRunAwaitingApprovalNotificationEmail",
      ],
      ["sendCalibrationRunApprovedNotification", "renderCalibrationRunApprovedNotificationEmail"],
      ["sendCalibrationRunRejectedNotification", "renderCalibrationRunRejectedNotificationEmail"],
    ] as const)("%s treats a rejected address as a failure", async (method, seam) => {
      spyOnProtected(service, seam).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
      mockCreateTransport.mockReturnValue({
        sendMail: vi.fn().mockReturnValue({
          messageId: "test-message-id",
          accepted: [],
          rejected: [MOCK_EMAIL],
          pending: [],
        }),
      });

      const result = await service[method](input);

      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });
  });

  describe("the data export notifications", () => {
    const sentMail = () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });
      return mockSendMail;
    };

    it("sendDataExportReadyNotification names the format as a person reads it and links the Data tab", async () => {
      const mockRender = spyOnProtected(
        service,
        "renderDataExportReadyNotificationEmail",
      ).mockResolvedValue({ html: MOCK_HTML_CONTENT, text: MOCK_TEXT_CONTENT });
      const mockSendMail = sentMail();

      const result = await service.sendDataExportReadyNotification({
        experimentId: MOCK_EXPERIMENT_ID,
        experimentName: "Drought trial",
        format: "json-array",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRender).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        experimentName: "Drought trial",
        format: "JSON array",
        dataUrl: `http://localhost:3000/platform/experiments/${MOCK_EXPERIMENT_ID}/data`,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: "Your JSON array export of Drought trial is ready",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it.each([
      [
        "renderDataExportReadyNotificationEmail",
        () =>
          service.sendDataExportReadyNotification({
            experimentId: MOCK_EXPERIMENT_ID,
            experimentName: "Drought trial",
            format: "csv",
            email: MOCK_EMAIL,
          }),
      ],
      [
        "renderDataExportFailedNotificationEmail",
        () =>
          service.sendDataExportFailedNotification({
            experimentId: MOCK_EXPERIMENT_ID,
            experimentName: "Drought trial",
            email: MOCK_EMAIL,
          }),
      ],
    ] as const)("%s: a rejected address is reported as a failure", async (seam, send) => {
      spyOnProtected(service, seam).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
      mockCreateTransport.mockReturnValue({
        sendMail: vi.fn().mockReturnValue({
          messageId: "test-message-id",
          accepted: [],
          rejected: [MOCK_EMAIL],
          pending: [],
        }),
      });

      const result = await send();

      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("sendDataExportReadyNotification keeps a format it has no label for", async () => {
      const mockRender = spyOnProtected(
        service,
        "renderDataExportReadyNotificationEmail",
      ).mockResolvedValue({ html: MOCK_HTML_CONTENT, text: MOCK_TEXT_CONTENT });
      sentMail();

      await service.sendDataExportReadyNotification({
        experimentId: MOCK_EXPERIMENT_ID,
        experimentName: "Drought trial",
        format: "feather",
        email: MOCK_EMAIL,
      });

      expect(mockRender).toHaveBeenCalledWith(expect.objectContaining({ format: "feather" }));
    });

    it("sendDataExportFailedNotification links the Data tab and sends it to the address", async () => {
      const mockRender = spyOnProtected(
        service,
        "renderDataExportFailedNotificationEmail",
      ).mockResolvedValue({ html: MOCK_HTML_CONTENT, text: MOCK_TEXT_CONTENT });
      const mockSendMail = sentMail();

      const result = await service.sendDataExportFailedNotification({
        experimentId: MOCK_EXPERIMENT_ID,
        experimentName: "Drought trial",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRender).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        experimentName: "Drought trial",
        dataUrl: `http://localhost:3000/platform/experiments/${MOCK_EXPERIMENT_ID}/data`,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: "Your export of Drought trial failed",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });
  });

  describe("the data upload notifications", () => {
    const sentMail = () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });
      return mockSendMail;
    };

    it("sendDataUploadCompletedNotification renders its template with the Data tab link and sends it to the address", async () => {
      const mockRender = spyOnProtected(
        service,
        "renderDataUploadCompletedNotificationEmail",
      ).mockResolvedValue({ html: MOCK_HTML_CONTENT, text: MOCK_TEXT_CONTENT });
      const mockSendMail = sentMail();

      const result = await service.sendDataUploadCompletedNotification({
        experimentId: MOCK_EXPERIMENT_ID,
        experimentName: "Drought trial",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRender).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        experimentName: "Drought trial",
        dataUrl: `http://localhost:3000/platform/experiments/${MOCK_EXPERIMENT_ID}/data`,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: "Your upload to Drought trial is ready to query",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("sendDataUploadPartlyCompletedNotification renders its template with the left-out files and the Data tab link and sends it to the address", async () => {
      const mockRender = spyOnProtected(
        service,
        "renderDataUploadPartlyCompletedNotificationEmail",
      ).mockResolvedValue({ html: MOCK_HTML_CONTENT, text: MOCK_TEXT_CONTENT });
      const mockSendMail = sentMail();

      const result = await service.sendDataUploadPartlyCompletedNotification({
        experimentId: MOCK_EXPERIMENT_ID,
        experimentName: "Drought trial",
        skippedCount: "2",
        skippedFiles: "broken.csv — could not be read\nempty.csv — no rows",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRender).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        experimentName: "Drought trial",
        skippedCount: "2",
        skippedFiles: "broken.csv — could not be read\nempty.csv — no rows",
        dataUrl: `http://localhost:3000/platform/experiments/${MOCK_EXPERIMENT_ID}/data`,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: "Your upload to Drought trial is ready to query, with files left out",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("sendDataUploadFailedNotification renders its template with the table and the Data tab link and sends it to the address", async () => {
      const mockRender = spyOnProtected(
        service,
        "renderDataUploadFailedNotificationEmail",
      ).mockResolvedValue({ html: MOCK_HTML_CONTENT, text: MOCK_TEXT_CONTENT });
      const mockSendMail = sentMail();

      const result = await service.sendDataUploadFailedNotification({
        experimentId: MOCK_EXPERIMENT_ID,
        experimentName: "Drought trial",
        tableName: "leaf_traits",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRender).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        experimentName: "Drought trial",
        tableName: "leaf_traits",
        dataUrl: `http://localhost:3000/platform/experiments/${MOCK_EXPERIMENT_ID}/data`,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: "Your upload to leaf_traits in Drought trial failed",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });
  });

  describe("sendTransferRequestConfirmation", () => {
    const MOCK_EMAIL = "test@example.com";
    const MOCK_PROJECT_ID_OLD = "project-123";
    const MOCK_PROJECT_URL_OLD = "https://photosynq.org/projects/123";

    it("should successfully send confirmation email", async () => {
      // Arrange
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);

      // Verify transport creation
      expect(mockCreateTransport).toHaveBeenCalledWith("smtp://localhost:1025");

      // Verify email render function was called
      expect(mockRenderTransferRequestConfirmation).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        projectIdOld: MOCK_PROJECT_ID_OLD,
        projectUrlOld: MOCK_PROJECT_URL_OLD,
        userEmail: MOCK_EMAIL,
      });

      // Verify sendMail was called with correct parameters
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: {
          name: "openJII",
          address: "noreply@localhost",
        },
        subject: "Project Transfer Request Received - openJII",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("should handle email with rejected addresses", async () => {
      // Arrange
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [],
        rejected: [MOCK_EMAIL],
        pending: [],
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("should handle email with pending addresses", async () => {
      // Arrange
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [],
        rejected: [],
        pending: [MOCK_EMAIL],
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("should handle multiple failed addresses", async () => {
      // Arrange
      const rejectedEmail1 = "rejected1@example.com";
      const rejectedEmail2 = "rejected2@example.com";
      const pendingEmail = "pending@example.com";

      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [],
        rejected: [rejectedEmail1, rejectedEmail2],
        pending: [pendingEmail],
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("should handle failed addresses with object format", async () => {
      // Arrange
      const failedAddressObject = { address: "failed@example.com" };

      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [],
        rejected: [failedAddressObject],
        pending: [],
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("should handle nodemailer transport creation errors", async () => {
      // Arrange
      const transportError = new Error("Failed to create transport");
      mockCreateTransport.mockImplementation(() => {
        throw transportError;
      });

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: Failed to create transport");
    });

    it("should handle email rendering errors", async () => {
      // Arrange
      const renderError = new Error("Failed to render email template");
      mockRenderTransferRequestConfirmation.mockRejectedValue(renderError);

      const mockTransport = {
        sendMail: vi.fn(),
      };
      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: Failed to render email template");
    });

    it("should handle sendMail errors", async () => {
      // Arrange
      const sendMailError = new Error("SMTP connection failed");
      const mockSendMail = vi.fn().mockImplementation(() => {
        throw sendMailError;
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: SMTP connection failed");
    });

    it("should handle missing rejected and pending properties gracefully", async () => {
      // Arrange
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);

      // Should not throw error when rejected/pending are undefined
      expect(mockSendMail).toHaveBeenCalled();
    });

    it("should handle non-Error exceptions", async () => {
      // Arrange
      const stringError = new Error("String error message");
      mockCreateTransport.mockImplementation(() => {
        throw stringError;
      });

      // Act
      const result = await service.sendTransferRequestConfirmation(
        MOCK_EMAIL,
        MOCK_PROJECT_ID_OLD,
        MOCK_PROJECT_URL_OLD,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: String error message");
    });
  });

  describe("sendProjectTransferComplete", () => {
    const MOCK_EMAIL = "test@example.com";
    const MOCK_EXPERIMENT_ID = "exp-456";
    const MOCK_EXPERIMENT_NAME = "Transferred Experiment";

    it("should successfully send project transfer complete email", async () => {
      // Arrange
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendProjectTransferComplete(
        MOCK_EMAIL,
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
      );

      // Assert
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);

      // Verify transport creation
      expect(mockCreateTransport).toHaveBeenCalledWith("smtp://localhost:1025");

      // Verify email render function was called
      expect(mockRenderProjectTransferComplete).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        experimentName: MOCK_EXPERIMENT_NAME,
        experimentUrl: `http://localhost:3000/platform/experiments/${MOCK_EXPERIMENT_ID}`,
      });

      // Verify sendMail was called with correct parameters
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: {
          name: "openJII",
          address: "noreply@localhost",
        },
        subject: "Project Transfer Complete - openJII",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("should handle email with rejected addresses", async () => {
      // Arrange
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [],
        rejected: [MOCK_EMAIL],
        pending: [],
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendProjectTransferComplete(
        MOCK_EMAIL,
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("should handle nodemailer transport creation errors", async () => {
      // Arrange
      const transportError = new Error("Failed to create transport");
      mockCreateTransport.mockImplementation(() => {
        throw transportError;
      });

      // Act
      const result = await service.sendProjectTransferComplete(
        MOCK_EMAIL,
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: Failed to create transport");
    });

    it("should handle email rendering errors", async () => {
      // Arrange
      const renderError = new Error("Failed to render email template");
      mockRenderProjectTransferComplete.mockRejectedValue(renderError);

      const mockTransport = {
        sendMail: vi.fn(),
      };
      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendProjectTransferComplete(
        MOCK_EMAIL,
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: Failed to render email template");
    });

    it("should handle sendMail errors", async () => {
      // Arrange
      const sendMailError = new Error("SMTP connection failed");
      const mockSendMail = vi.fn().mockImplementation(() => {
        throw sendMailError;
      });

      const mockTransport = {
        sendMail: mockSendMail,
      };

      mockCreateTransport.mockReturnValue(mockTransport);

      // Act
      const result = await service.sendProjectTransferComplete(
        MOCK_EMAIL,
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
      );

      // Assert
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: SMTP connection failed");
    });
  });

  describe("sendJoinRequestSubmittedNotification", () => {
    const MOCK_ADMIN_EMAIL = "admin@example.com";
    const MOCK_REQUESTER_NAME = "Jane Doe";
    const MOCK_MESSAGE = "I would like to join this experiment.";

    it("should successfully send notification with message", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_ADMIN_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendJoinRequestSubmittedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_NAME,
        MOCK_ADMIN_EMAIL,
        MOCK_MESSAGE,
      );

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(mockCreateTransport).toHaveBeenCalledWith("smtp://localhost:1025");
      expect(mockRenderJoinRequestSubmittedEmail).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        experimentName: MOCK_EXPERIMENT_NAME,
        experimentUrl: `http://localhost:3000/platform/experiments/${MOCK_EXPERIMENT_ID}`,
        requesterName: MOCK_REQUESTER_NAME,
        message: MOCK_MESSAGE,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_ADMIN_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: `New request to join ${MOCK_EXPERIMENT_NAME} on openJII`,
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("should successfully send notification without message", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_ADMIN_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendJoinRequestSubmittedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_NAME,
        MOCK_ADMIN_EMAIL,
      );

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(mockRenderJoinRequestSubmittedEmail).toHaveBeenCalledWith(
        expect.objectContaining({ message: undefined }),
      );
    });

    it("should handle email with rejected addresses", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [],
        rejected: [MOCK_ADMIN_EMAIL],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendJoinRequestSubmittedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_NAME,
        MOCK_ADMIN_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("should handle email with pending addresses", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [],
        rejected: [],
        pending: [MOCK_ADMIN_EMAIL],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendJoinRequestSubmittedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_NAME,
        MOCK_ADMIN_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("should handle transport creation errors", async () => {
      mockCreateTransport.mockImplementation(() => {
        throw new Error("Failed to create transport");
      });

      const result = await service.sendJoinRequestSubmittedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_NAME,
        MOCK_ADMIN_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: Failed to create transport");
    });

    it("should handle email rendering errors", async () => {
      mockRenderJoinRequestSubmittedEmail.mockRejectedValue(
        new Error("Failed to render email template"),
      );
      mockCreateTransport.mockReturnValue({ sendMail: vi.fn() });

      const result = await service.sendJoinRequestSubmittedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_NAME,
        MOCK_ADMIN_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: Failed to render email template");
    });

    it("should handle sendMail errors", async () => {
      const mockSendMail = vi.fn().mockImplementation(() => {
        throw new Error("SMTP connection failed");
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendJoinRequestSubmittedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_NAME,
        MOCK_ADMIN_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: SMTP connection failed");
    });
  });

  describe("sendJoinRequestRejectedNotification", () => {
    const MOCK_REQUESTER_EMAIL = "requester@example.com";

    it("should successfully send notification", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_REQUESTER_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendJoinRequestRejectedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_EMAIL,
      );

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(mockCreateTransport).toHaveBeenCalledWith("smtp://localhost:1025");
      expect(mockRenderJoinRequestRejectedEmail).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        experimentName: MOCK_EXPERIMENT_NAME,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_REQUESTER_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: `Update on your request to join ${MOCK_EXPERIMENT_NAME}`,
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("should handle email with rejected addresses", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [],
        rejected: [MOCK_REQUESTER_EMAIL],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendJoinRequestRejectedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("should handle email with pending addresses", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [],
        rejected: [],
        pending: [MOCK_REQUESTER_EMAIL],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendJoinRequestRejectedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });

    it("should handle transport creation errors", async () => {
      mockCreateTransport.mockImplementation(() => {
        throw new Error("Failed to create transport");
      });

      const result = await service.sendJoinRequestRejectedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: Failed to create transport");
    });

    it("should handle email rendering errors", async () => {
      mockRenderJoinRequestRejectedEmail.mockRejectedValue(
        new Error("Failed to render email template"),
      );
      mockCreateTransport.mockReturnValue({ sendMail: vi.fn() });

      const result = await service.sendJoinRequestRejectedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: Failed to render email template");
    });

    it("should handle sendMail errors", async () => {
      const mockSendMail = vi.fn().mockImplementation(() => {
        throw new Error("SMTP connection failed");
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendJoinRequestRejectedNotification(
        MOCK_EXPERIMENT_ID,
        MOCK_EXPERIMENT_NAME,
        MOCK_REQUESTER_EMAIL,
      );

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: SMTP connection failed");
    });
  });

  describe("sendOrganizationInvitationNotification", () => {
    const MOCK_ORGANIZATION_ID = "org-123";
    const MOCK_ORGANIZATION_NAME = "Photosynthesis Lab";
    const MOCK_INVITEE_EMAIL = "invitee@example.com";

    it("renders the shared invitation template with the account tab as the link", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_INVITEE_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendOrganizationInvitationNotification(
        MOCK_ORGANIZATION_ID,
        MOCK_ORGANIZATION_NAME,
        MOCK_ACTOR,
        "admin",
        MOCK_INVITEE_EMAIL,
      );

      assertSuccess(result);
      // The same template and destination `packages/auth` uses for an invitee with
      // no account, so the two halves of the split read identically.
      expect(mockRenderOrganizationInvitationEmail).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        organizationName: MOCK_ORGANIZATION_NAME,
        inviteUrl: "http://localhost:3000/platform/account/invitations",
        inviterName: MOCK_ACTOR,
        role: "admin",
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_INVITEE_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: `You've been invited to join ${MOCK_ORGANIZATION_NAME}`,
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("reports a failed send as a failure rather than throwing", async () => {
      mockCreateTransport.mockReturnValue({
        sendMail: vi.fn().mockImplementation(() => {
          throw new Error("SMTP connection failed");
        }),
      });

      const result = await service.sendOrganizationInvitationNotification(
        MOCK_ORGANIZATION_ID,
        MOCK_ORGANIZATION_NAME,
        MOCK_ACTOR,
        "member",
        MOCK_INVITEE_EMAIL,
      );

      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: SMTP connection failed");
    });
  });

  describe("sendOrganizationRoleChangedNotification", () => {
    const MOCK_ORGANIZATION_ID = "org-123";
    const MOCK_ORGANIZATION_NAME = "Photosynthesis Lab";
    let mockRenderOrganizationRoleChangedEmail: MockInstance;

    beforeEach(() => {
      mockRenderOrganizationRoleChangedEmail = spyOnProtected(
        service,
        "renderOrganizationRoleChangedEmail",
      ).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("renders the role template with the worded role and the organization's page", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendOrganizationRoleChangedNotification({
        organizationId: MOCK_ORGANIZATION_ID,
        organizationName: MOCK_ORGANIZATION_NAME,
        actor: MOCK_ACTOR,
        role: "an admin of",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRenderOrganizationRoleChangedEmail).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        organizationName: MOCK_ORGANIZATION_NAME,
        organizationUrl: `http://localhost:3000/platform/organizations/${MOCK_ORGANIZATION_ID}`,
        actor: MOCK_ACTOR,
        role: "an admin of",
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: `Your role in ${MOCK_ORGANIZATION_NAME} changed on the openJII Platform`,
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("treats a rejected address as a failure", async () => {
      mockCreateTransport.mockReturnValue({
        sendMail: vi.fn().mockReturnValue({
          messageId: "test-message-id",
          accepted: [],
          rejected: [MOCK_EMAIL],
          pending: [],
        }),
      });

      const result = await service.sendOrganizationRoleChangedNotification({
        organizationId: MOCK_ORGANIZATION_ID,
        organizationName: MOCK_ORGANIZATION_NAME,
        actor: MOCK_ACTOR,
        role: "a member of",
        email: MOCK_EMAIL,
      });

      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });
  });

  describe("sendOrganizationMembershipRemovedNotification", () => {
    const MOCK_ORGANIZATION_NAME = "Photosynthesis Lab";
    let mockRenderOrganizationMembershipRemovedEmail: MockInstance;

    beforeEach(() => {
      mockRenderOrganizationMembershipRemovedEmail = spyOnProtected(
        service,
        "renderOrganizationMembershipRemovedEmail",
      ).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("renders the removal template with no link and sends it to the address", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendOrganizationMembershipRemovedNotification({
        organizationName: MOCK_ORGANIZATION_NAME,
        actor: MOCK_ACTOR,
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRenderOrganizationMembershipRemovedEmail).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        organizationName: MOCK_ORGANIZATION_NAME,
        actor: MOCK_ACTOR,
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: `You were removed from ${MOCK_ORGANIZATION_NAME} on the openJII Platform`,
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("treats a rejected address as a failure", async () => {
      mockCreateTransport.mockReturnValue({
        sendMail: vi.fn().mockReturnValue({
          messageId: "test-message-id",
          accepted: [],
          rejected: [MOCK_EMAIL],
          pending: [],
        }),
      });

      const result = await service.sendOrganizationMembershipRemovedNotification({
        organizationName: MOCK_ORGANIZATION_NAME,
        actor: MOCK_ACTOR,
        email: MOCK_EMAIL,
      });

      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: EREJECTED");
    });
  });

  describe("sendApiKeyCreatedNotification", () => {
    let mockRenderApiKeyCreatedNotificationEmail: MockInstance;

    beforeEach(() => {
      mockRenderApiKeyCreatedNotificationEmail = spyOnProtected(
        service,
        "renderApiKeyCreatedNotificationEmail",
      ).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("renders the key's name with a link to the API keys tab and sends it to the address", async () => {
      const mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });

      const result = await service.sendApiKeyCreatedNotification({
        keyName: "Field laptop",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRenderApiKeyCreatedNotificationEmail).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        keyName: "Field laptop",
        apiKeysUrl: "http://localhost:3000/platform/account/api-keys",
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: "A new API key was added to your openJII account",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });
  });

  describe("sendPasskeyAddedNotification", () => {
    let mockRenderPasskeyAddedNotificationEmail: MockInstance;
    let mockSendMail: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      mockRenderPasskeyAddedNotificationEmail = spyOnProtected(
        service,
        "renderPasskeyAddedNotificationEmail",
      ).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
      mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });
    });

    it("renders the passkey's name with a link to the Security tab and sends it to the address", async () => {
      const result = await service.sendPasskeyAddedNotification({
        passkeyName: "Google Password Manager",
        email: MOCK_EMAIL,
      });

      assertSuccess(result);
      expect(mockRenderPasskeyAddedNotificationEmail).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        passkeyName: "Google Password Manager",
        securityUrl: "http://localhost:3000/platform/account/security",
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: "A new passkey was added to your openJII account",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("renders without a name when the passkey has none", async () => {
      const result = await service.sendPasskeyAddedNotification({ email: MOCK_EMAIL });

      assertSuccess(result);
      expect(mockRenderPasskeyAddedNotificationEmail).toHaveBeenCalledWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
        passkeyName: undefined,
        securityUrl: "http://localhost:3000/platform/account/security",
      });
      expect(mockSendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: MOCK_EMAIL,
          subject: "A new passkey was added to your openJII account",
        }),
      );
    });
  });

  describe("sendEmailAddressChangedNotification", () => {
    let mockRenderEmailAddressChangedNotificationEmail: MockInstance;
    let mockSendMail: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      mockRenderEmailAddressChangedNotificationEmail = spyOnProtected(
        service,
        "renderEmailAddressChangedNotificationEmail",
      ).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
      mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });
    });

    it("renders the notice, naming no address, and sends it to the address given", async () => {
      const result = await service.sendEmailAddressChangedNotification({ email: MOCK_EMAIL });

      assertSuccess(result);
      expect(mockRenderEmailAddressChangedNotificationEmail).toHaveBeenCalledExactlyOnceWith({
        host: "localhost:3000",
        baseUrl: "http://localhost:3000",
      });
      expect(mockSendMail).toHaveBeenCalledWith({
        to: MOCK_EMAIL,
        from: { name: "openJII", address: "noreply@localhost" },
        subject: "The email address on your openJII account was changed",
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });
    });

    it("fails when the email cannot be sent", async () => {
      mockSendMail.mockRejectedValue(new Error("SMTP down"));

      const result = await service.sendEmailAddressChangedNotification({ email: MOCK_EMAIL });

      assertFailure(result);
    });

    describe("what a failed send logs and answers", () => {
      const RECIPIENT = "amara@knust.edu.gh";
      let logError: MockInstance<Logger["error"]>;
      let logWarn: MockInstance<Logger["warn"]>;

      beforeEach(() => {
        logError = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
        logWarn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      });

      const failWith = async (error: unknown) => {
        mockSendMail.mockRejectedValue(error);
        const result = await service.sendEmailAddressChangedNotification({ email: RECIPIENT });
        assertFailure(result);
        return result.error;
      };

      // Messages and server replies included; JSON would drop an Error's message.
      const everything = (returned: unknown) =>
        inspect([logError.mock.calls, logWarn.mock.calls, returned], { depth: 10 });

      it("describes a server's rejection by its fields alone", async () => {
        const error = await failWith(
          Object.assign(
            new Error(`Can't send mail - all recipients were rejected: 550 5.1.1 <${RECIPIENT}>`),
            {
              code: "EENVELOPE",
              command: "RCPT TO",
              responseCode: 550,
              response: `550 5.1.1 <${RECIPIENT}>: Recipient address rejected`,
            },
          ),
        );

        expect(error.message).toBe("Failed to send email: EENVELOPE (RCPT TO, 550)");
        expect(logError).toHaveBeenCalledOnce();
        expect(logError.mock.calls[0][0]).toStrictEqual({
          msg: "Failed to send email address changed notification",
          operation: "sendEmailAddressChangedNotification",
          failure: "EENVELOPE",
          command: "RCPT TO",
          responseCode: 550,
          errorCode: ErrorCodes.EMAIL_SEND_FAILED,
        });
        expect(everything(error)).not.toContain(RECIPIENT);
      });

      it("describes a connection error with only a code by that code", async () => {
        const error = await failWith(
          Object.assign(new Error(`Connection closed while sending to ${RECIPIENT}`), {
            code: "ECONNECTION",
          }),
        );

        expect(error.message).toBe("Failed to send email: ECONNECTION");
        expect(logWarn.mock.calls[0][0]).toStrictEqual({
          msg: "Failed to send email address changed notification",
          operation: "sendEmailAddressChangedNotification",
          failure: "ECONNECTION",
        });
        expect(everything(error)).not.toContain(RECIPIENT);
      });

      it("still answers an unreachable relay with its own error, as a warning", async () => {
        const error = await failWith(
          Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1025"), {
            code: "ECONNECTION",
            command: "CONN",
          }),
        );

        expect(error.code).toBe(ErrorCodes.EMAIL_RELAY_UNREACHABLE);
        expect(error.message).toBe("Failed to send email: ECONNECTION (CONN)");
        expect(logWarn).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ failure: "ECONNECTION", command: "CONN" }),
        );
        expect(logError).not.toHaveBeenCalled();
      });

      it("logs and answers the message of a failure from our own code", async () => {
        mockRenderEmailAddressChangedNotificationEmail.mockRejectedValue(
          new Error("Template email-address-changed failed to render"),
        );

        const result = await service.sendEmailAddressChangedNotification({ email: RECIPIENT });

        assertFailure(result);
        expect(result.error.message).toBe(
          "Failed to send email: Template email-address-changed failed to render",
        );
        expect(logError).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            failure: "Error",
            errorMessage: "Template email-address-changed failed to render",
          }),
        );
        expect(mockSendMail).not.toHaveBeenCalled();
      });

      it("logs no message for an error the mail library raised without a code", async () => {
        const closed = new Error(`Connection closed while sending to ${RECIPIENT}`);
        closed.stack = [
          `Error: ${closed.message}`,
          "    at SMTPTransport.<anonymous> (/app/node_modules/nodemailer/dist/cjs/smtp-transport/index.js:326:29)",
        ].join("\n");

        const error = await failWith(closed);

        expect(error.message).toBe("Failed to send email: Error");
        expect(logError.mock.calls[0][0]).not.toHaveProperty("errorMessage");
        expect(everything(error)).not.toContain(RECIPIENT);
      });

      it("logs no field of the wrong type", async () => {
        const error = await failWith(
          Object.assign(new Error(`rejected ${RECIPIENT}`), {
            code: "EENVELOPE",
            command: { line: `RCPT TO:<${RECIPIENT}>` },
            responseCode: `550 <${RECIPIENT}>`,
          }),
        );

        expect(error.message).toBe("Failed to send email: EENVELOPE");
        expect(logError.mock.calls[0][0]).not.toHaveProperty("command");
        expect(logError.mock.calls[0][0]).not.toHaveProperty("responseCode");
        expect(everything(error)).not.toContain(RECIPIENT);
      });
    });
  });

  describe("sendAppConnectionNotification", () => {
    const app = { appName: "Research Notebook", email: MOCK_EMAIL };
    const securityUrl = "http://localhost:3000/platform/account/security";

    function acceptingTransport() {
      const sendMail = vi.fn<(message: SendMailOptions) => Promise<unknown>>().mockResolvedValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail });
      return sendMail;
    }

    it("renders and sends the connected app's name, permission, and Security link", async () => {
      const sendMail = acceptingTransport();

      const result = await service.sendAppConnectionNotification({
        ...app,
        type: "app_connected",
        connectedAt: "2026-12-02T09:30:00.000Z",
        readAccess: "true",
      });

      assertSuccess(result);
      expect(sendMail).toHaveBeenCalledOnce();
      const [[message]] = sendMail.mock.calls;
      expect(message.to).toBe(MOCK_EMAIL);
      expect(message.subject).toBe("An app was connected to your openJII account");
      for (const body of [message.html, message.text]) {
        expect(body).toContain(app.appName);
        expect(body).toContain("Can read what you can open in openJII");
        expect(body).toContain(securityUrl);
      }
      expect(message.html).toContain(`href="${securityUrl}"`);
    });

    it.each([undefined, "profile"])(
      "uses shared consent wording with added scopes %s",
      async (addedScopes) => {
        const sendMail = acceptingTransport();

        const result = await service.sendAppConnectionNotification({
          ...app,
          type: "app_connected",
          connectedAt: "2026-12-02T09:30:00.000Z",
          grantedScopes: "openid openjii:read profile offline_access",
          addedScopes,
        });

        assertSuccess(result);
        expect(sendMail).toHaveBeenCalledOnce();
        const [[message]] = sendMail.mock.calls;
        const profile = "Can see your name and, if you have one, your profile picture";
        for (const body of [message.html, message.text]) {
          expect(body).toMatch(
            /Can read what you can open in openJII, including your name and\s+email address/,
          );
          expect(body).toContain("Stays connected after you sign out");
          expect(body).toContain(addedScopes ? `New permission: ${profile}` : profile);
          if (!addedScopes) expect(body).not.toContain("New permission");
        }
      },
    );

    it("describes API approval once in both notification formats", async () => {
      const sendMail = acceptingTransport();
      assertSuccess(
        await service.sendAppConnectionNotification({
          ...app,
          type: "app_connected",
          connectedAt: "2026-12-02T09:30:00.000Z",
          grantedScopes: "openjii:read openjii:api:read openjii:write openjii:api:write",
          addedScopes: "openjii:write openjii:api:write",
        }),
      );
      const [[message]] = sendMail.mock.calls;
      for (const content of [message.html, message.text]) {
        if (typeof content !== "string") throw new Error("Expected rendered email content");
        const body = content.replace(/\s+/g, " ");
        expect(body).toContain("The app can use approved API queries to read private records");
        expect(body).toContain(
          "cannot obtain temporary cloud credentials or signed links for uploads or export downloads",
        );
        expect(body).toContain("contact details and device information you can view");
        expect(body).toContain("cannot fetch or create an experiment join code");
        expect(body).toContain("redeem a code it already has or revoke a join code");
        expect(body).toContain("place and research organization lookups to third-party services");
        expect(body).toContain(
          "New permission: Depending on your permissions and enabled features, approved API actions can include creating, sharing and deleting work",
        );
        expect(body).toContain("changing device settings and revoking device credentials");
        expect(body).toContain(
          "cannot delete your account and cannot issue or rotate device credentials",
        );
        expect(body).not.toContain("Can create and edit protocols");
      }
    });

    it("renders and sends the disconnected app's name and Security link", async () => {
      const sendMail = acceptingTransport();

      const result = await service.sendAppConnectionNotification({
        ...app,
        type: "app_disconnected",
      });

      assertSuccess(result);
      expect(sendMail).toHaveBeenCalledOnce();
      const [[message]] = sendMail.mock.calls;
      expect(message.to).toBe(MOCK_EMAIL);
      expect(message.subject).toBe("An app was disconnected from your openJII account");
      expect(message.html).toContain(app.appName);
      expect(message.html).toContain("was disconnected from your openJII account.");
      expect(message.html).toContain(`href="${securityUrl}"`);
      expect(message.text).toContain(
        "Research Notebook was disconnected from your openJII account.",
      );
      expect(message.text).toContain(securityUrl);
    });

    it("returns a failure when the transport rejects the send", async () => {
      const sendMail = vi.fn().mockRejectedValue(new Error("SMTP connection failed"));
      mockCreateTransport.mockReturnValue({ sendMail });

      const result = await service.sendAppConnectionNotification({
        ...app,
        type: "app_disconnected",
      });

      expect(sendMail).toHaveBeenCalledOnce();
      assertFailure(result);
      expect(result.error.message).toBe("Failed to send email: SMTP connection failed");
    });

    it("keeps the recipient out of the error result and log context", async () => {
      const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
      const rejected = Object.assign(new Error(`Recipient rejected: ${MOCK_EMAIL}`), {
        code: "EENVELOPE",
      });
      mockCreateTransport.mockReturnValue({ sendMail: vi.fn().mockRejectedValue(rejected) });

      try {
        const result = await service.sendAppConnectionNotification({
          ...app,
          type: "app_disconnected",
        });

        assertFailure(result);
        expect(log).toHaveBeenCalledOnce();
        expect(inspect([result.error, log.mock.calls], { depth: 10 })).not.toContain(MOCK_EMAIL);
      } finally {
        log.mockRestore();
      }
    });
  });

  describe("the unsubscribe footer", () => {
    const FOOTER = {
      categoryLabel: "Requests and invitations",
      settingsUrl: "http://localhost:3000/platform/account/notifications",
      unsubscribeUrl: "http://localhost:3000/unsubscribe?token=signed",
      oneClickUrl: "http://localhost:3020/api/v1/notifications/email/unsubscribe/signed",
    };
    type Footer = typeof FOOTER;

    const METHODS: [string, string, (unsubscribe?: Footer) => Promise<Result<void>>][] = [
      [
        "sendAccessGrantedNotification",
        "renderAccessGrantedNotificationEmail",
        (unsubscribe) =>
          service.sendAccessGrantedNotification({
            resourceType: "experiment",
            resourceId: MOCK_EXPERIMENT_ID,
            resourceName: MOCK_EXPERIMENT_NAME,
            actor: MOCK_ACTOR,
            role: "a member who can view",
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendResourceDeletedNotification",
        "renderResourceDeletedNotificationEmail",
        (unsubscribe) =>
          service.sendResourceDeletedNotification({
            resourceType: "workbook",
            resourceName: MOCK_EXPERIMENT_NAME,
            actor: MOCK_ACTOR,
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendExperimentMadePublicNotification",
        "renderExperimentMadePublicNotificationEmail",
        (unsubscribe) =>
          service.sendExperimentMadePublicNotification(
            MOCK_EXPERIMENT_ID,
            MOCK_EXPERIMENT_NAME,
            MOCK_EMAIL,
            unsubscribe,
          ),
      ],
      [
        "sendTransferRequestConfirmation",
        "renderTransferRequestConfirmationEmail",
        (unsubscribe) =>
          service.sendTransferRequestConfirmation(
            MOCK_EMAIL,
            "project-123",
            "https://photosynq.org/projects/123",
            unsubscribe,
          ),
      ],
      [
        "sendProjectTransferComplete",
        "renderProjectTransferCompleteEmail",
        (unsubscribe) =>
          service.sendProjectTransferComplete(
            MOCK_EMAIL,
            MOCK_EXPERIMENT_ID,
            MOCK_EXPERIMENT_NAME,
            unsubscribe,
          ),
      ],
      [
        "sendJoinRequestSubmittedNotification",
        "renderJoinRequestSubmittedEmail",
        (unsubscribe) =>
          service.sendJoinRequestSubmittedNotification(
            MOCK_EXPERIMENT_ID,
            MOCK_EXPERIMENT_NAME,
            MOCK_ACTOR,
            MOCK_EMAIL,
            "Hello",
            unsubscribe,
          ),
      ],
      [
        "sendJoinRequestRejectedNotification",
        "renderJoinRequestRejectedEmail",
        (unsubscribe) =>
          service.sendJoinRequestRejectedNotification(
            MOCK_EXPERIMENT_ID,
            MOCK_EXPERIMENT_NAME,
            MOCK_EMAIL,
            unsubscribe,
          ),
      ],
      [
        "sendOrganizationInvitationNotification",
        "renderOrganizationInvitationEmail",
        (unsubscribe) =>
          service.sendOrganizationInvitationNotification(
            "org-123",
            "Photosynthesis Lab",
            MOCK_ACTOR,
            "member",
            MOCK_EMAIL,
            unsubscribe,
          ),
      ],
      [
        "sendOrganizationJoinRequestSubmittedNotification",
        "renderOrganizationJoinRequestSubmittedEmail",
        (unsubscribe) =>
          service.sendOrganizationJoinRequestSubmittedNotification(
            "org-123",
            "Photosynthesis Lab",
            MOCK_ACTOR,
            MOCK_EMAIL,
            "Hello",
            unsubscribe,
          ),
      ],
      [
        "sendOrganizationJoinRequestApprovedNotification",
        "renderOrganizationJoinRequestApprovedEmail",
        (unsubscribe) =>
          service.sendOrganizationJoinRequestApprovedNotification(
            "org-123",
            "Photosynthesis Lab",
            MOCK_EMAIL,
            unsubscribe,
          ),
      ],
      [
        "sendOrganizationJoinRequestRejectedNotification",
        "renderOrganizationJoinRequestRejectedEmail",
        (unsubscribe) =>
          service.sendOrganizationJoinRequestRejectedNotification(
            "org-123",
            "Photosynthesis Lab",
            MOCK_EMAIL,
            unsubscribe,
          ),
      ],
      [
        "sendOrganizationRoleChangedNotification",
        "renderOrganizationRoleChangedEmail",
        (unsubscribe) =>
          service.sendOrganizationRoleChangedNotification({
            organizationId: "org-123",
            organizationName: "Photosynthesis Lab",
            actor: MOCK_ACTOR,
            role: "an admin of",
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendOrganizationMembershipRemovedNotification",
        "renderOrganizationMembershipRemovedEmail",
        (unsubscribe) =>
          service.sendOrganizationMembershipRemovedNotification({
            organizationName: "Photosynthesis Lab",
            actor: MOCK_ACTOR,
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendCalibrationRunAwaitingApprovalNotification",
        "renderCalibrationRunAwaitingApprovalNotificationEmail",
        (unsubscribe) =>
          service.sendCalibrationRunAwaitingApprovalNotification({
            deviceId: "device-123",
            deviceName: "Greenhouse 3 MiniPAR",
            definitionName: "PAR sweep",
            actor: MOCK_ACTOR,
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendCalibrationRunApprovedNotification",
        "renderCalibrationRunApprovedNotificationEmail",
        (unsubscribe) =>
          service.sendCalibrationRunApprovedNotification({
            deviceId: "device-123",
            deviceName: "Greenhouse 3 MiniPAR",
            definitionName: "PAR sweep",
            actor: MOCK_ACTOR,
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendCalibrationRunRejectedNotification",
        "renderCalibrationRunRejectedNotificationEmail",
        (unsubscribe) =>
          service.sendCalibrationRunRejectedNotification({
            deviceId: "device-123",
            deviceName: "Greenhouse 3 MiniPAR",
            definitionName: "PAR sweep",
            actor: MOCK_ACTOR,
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendDataExportReadyNotification",
        "renderDataExportReadyNotificationEmail",
        (unsubscribe) =>
          service.sendDataExportReadyNotification({
            experimentId: MOCK_EXPERIMENT_ID,
            experimentName: "Drought trial",
            format: "csv",
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendDataExportFailedNotification",
        "renderDataExportFailedNotificationEmail",
        (unsubscribe) =>
          service.sendDataExportFailedNotification({
            experimentId: MOCK_EXPERIMENT_ID,
            experimentName: "Drought trial",
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendDataUploadCompletedNotification",
        "renderDataUploadCompletedNotificationEmail",
        (unsubscribe) =>
          service.sendDataUploadCompletedNotification({
            experimentId: MOCK_EXPERIMENT_ID,
            experimentName: "Drought trial",
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendDataUploadPartlyCompletedNotification",
        "renderDataUploadPartlyCompletedNotificationEmail",
        (unsubscribe) =>
          service.sendDataUploadPartlyCompletedNotification({
            experimentId: MOCK_EXPERIMENT_ID,
            experimentName: "Drought trial",
            skippedCount: "2",
            skippedFiles: "broken.csv — could not be read\nempty.csv — no rows",
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
      [
        "sendDataUploadFailedNotification",
        "renderDataUploadFailedNotificationEmail",
        (unsubscribe) =>
          service.sendDataUploadFailedNotification({
            experimentId: MOCK_EXPERIMENT_ID,
            experimentName: "Drought trial",
            tableName: "leaf_traits",
            email: MOCK_EMAIL,
            unsubscribe,
          }),
      ],
    ];

    let mockSendMail: MockInstance;

    beforeEach(() => {
      mockSendMail = vi.fn().mockReturnValue({
        messageId: "test-message-id",
        accepted: [MOCK_EMAIL],
        rejected: [],
        pending: [],
      });
      mockCreateTransport.mockReturnValue({ sendMail: mockSendMail });
    });

    const renderSpy = (renderMethod: string) =>
      spyOnProtected(service, renderMethod).mockResolvedValue({
        html: MOCK_HTML_CONTENT,
        text: MOCK_TEXT_CONTENT,
      });

    it.each(METHODS)(
      "%s renders the links and sends both unsubscribe headers",
      async (_, renderMethod, send) => {
        const render = renderSpy(renderMethod);

        assertSuccess(await send(FOOTER));

        expect(render).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            unsubscribe: FOOTER,
          }),
        );
        expect(mockSendMail).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            to: MOCK_EMAIL,
            headers: {
              "List-Unsubscribe": `<${FOOTER.oneClickUrl}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          }),
        );
      },
    );

    it.each(METHODS)(
      "%s without a footer renders none and sends no unsubscribe header",
      async (_, renderMethod, send) => {
        const render = renderSpy(renderMethod);

        assertSuccess(await send());

        expect(render.mock.calls[0]?.[0]).toHaveProperty("unsubscribe", undefined);
        expect(mockSendMail.mock.calls[0]?.[0]).toHaveProperty("headers", undefined);
      },
    );

    it.each([
      [
        "sendApiKeyCreatedNotification",
        "renderApiKeyCreatedNotificationEmail",
        () => service.sendApiKeyCreatedNotification({ keyName: "Laptop", email: MOCK_EMAIL }),
      ],
      [
        "sendPasskeyAddedNotification",
        "renderPasskeyAddedNotificationEmail",
        () => service.sendPasskeyAddedNotification({ passkeyName: "Phone", email: MOCK_EMAIL }),
      ],
    ])(
      "%s, an account security email, sends no unsubscribe header",
      async (_, renderMethod, send) => {
        const render = renderSpy(renderMethod);

        assertSuccess(await send());

        expect(render.mock.calls[0]?.[0]).not.toHaveProperty("unsubscribe");
        expect(mockSendMail.mock.calls[0]?.[0]).toHaveProperty("headers", undefined);
      },
    );
  });

  describe("verifyTransport", () => {
    it("succeeds when the SMTP server accepts the login", async () => {
      mockCreateTransport.mockReturnValue({ verify: vi.fn().mockResolvedValue(true) });

      const result = await service.verifyTransport();

      assertSuccess(result);
    });

    it("fails with its own code when the SMTP server refuses the login", async () => {
      mockCreateTransport.mockReturnValue({
        verify: vi.fn().mockRejectedValue(new Error("535 Authentication failed")),
      });

      const result = await service.verifyTransport();

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.EMAIL_TRANSPORT_VERIFY_FAILED);
      expect(result.error.message).toContain("535 Authentication failed");
    });
  });

  describe("the transport's timeouts", () => {
    it("travel beside the url, and stay under the outbox lease", () => {
      // Shape first: the options and the url are one object, so they cannot end up in
      // createTransport's second argument, where nodemailer treats them as per-message
      // defaults and silently keeps its own ten-minute socket timeout.
      expect(mailTransportOptions("smtp://127.0.0.1:1025")).toEqual({
        url: "smtp://127.0.0.1:1025",
        ...MAIL_TRANSPORT_TIMEOUTS_MS,
      });

      // The lease hands a row to another task after this long on the premise that no
      // send outlives it; that premise holds only while each timeout is under it.
      for (const timeout of Object.values(MAIL_TRANSPORT_TIMEOUTS_MS)) {
        expect(timeout).toBeLessThan(LEASE_MS);
      }

      // And one attempt is given up on before the lease, so the slowest a send can
      // legitimately be — all three timeouts in turn — has to fit inside that.
      const slowestSend = Object.values(MAIL_TRANSPORT_TIMEOUTS_MS).reduce(
        (total, timeout) => total + timeout,
        0,
      );
      expect(slowestSend).toBeLessThan(ATTEMPT_DEADLINE_MS);
      expect(ATTEMPT_DEADLINE_MS).toBeLessThan(LEASE_MS);
    });
  });
});
