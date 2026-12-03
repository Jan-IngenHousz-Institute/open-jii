import { config } from "dotenv";
import type * as Nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { resolve } from "path";

import type * as AnalyticsServer from "@repo/analytics/server";
import type * as AuthServer from "@repo/auth/server";

// Setup environment variables for tests FIRST before any other imports
config({ path: resolve(import.meta.dirname, "../../.env.test") });

const mockGetSession = vi.fn().mockResolvedValue(null);

// Mock Better Auth to prevent database connection during import
vi.mock("@repo/auth/server", () => ({
  oauthAuthorizationServerMetadata: async (request: Request) =>
    (
      await vi.importActual<typeof AuthServer>("@repo/auth/server")
    ).oauthAuthorizationServerMetadata(request),
  oauthOpenIdConfigurationMetadata: async (request: Request) =>
    (
      await vi.importActual<typeof AuthServer>("@repo/auth/server")
    ).oauthOpenIdConfigurationMetadata(request),
  auth: {
    api: {
      getSession: mockGetSession,
      getJwks: async () =>
        (await vi.importActual<typeof AuthServer>("@repo/auth/server")).auth.api.getJwks(),
    },
    options: {
      trustedOrigins: ["http://localhost:3000"],
      baseURL: "http://localhost:3020",
      secret: "test-secret",
      hooks: {},
    },
    trustedOrigins: ["http://localhost:3000"],
    baseURL: "http://localhost:3020",
    secret: "test-secret",
  },
}));

// Allow real SMTP only to the loopback receiver opened by the spec.
vi.mock("nodemailer", async (importOriginal) => {
  const { createTransport } = await importOriginal<typeof Nodemailer>();
  return {
    createTransport: vi.fn((options?: SMTPTransport.Options) => {
      if (
        options?.url?.startsWith("smtp://127.0.0.1:") &&
        options.url === process.env.OPENJII_TEST_SMTP_URL
      ) {
        return createTransport(options);
      }
    }),
  };
});

// Mock email template rendering
vi.mock("@repo/transactional/render/access-granted-notification", () => ({
  renderAccessGrantedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/transfer-request-confirmation", () => ({
  renderTransferRequestConfirmation: vi.fn(),
}));

vi.mock("@repo/transactional/render/project-transfer-complete", () => ({
  renderProjectTransferComplete: vi.fn(),
}));

vi.mock("@repo/transactional/render/resource-deleted-notification", () => ({
  renderResourceDeletedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/organization-role-changed", () => ({
  renderOrganizationRoleChanged: vi.fn(),
}));

vi.mock("@repo/transactional/render/organization-membership-removed", () => ({
  renderOrganizationMembershipRemoved: vi.fn(),
}));

vi.mock("@repo/transactional/render/experiment-made-public-notification", () => ({
  renderExperimentMadePublicNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/api-key-created-notification", () => ({
  renderApiKeyCreatedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/passkey-added-notification", () => ({
  renderPasskeyAddedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/email-address-changed-notification", () => ({
  renderEmailAddressChangedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/calibration-run-awaiting-approval-notification", () => ({
  renderCalibrationRunAwaitingApprovalNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/calibration-run-approved-notification", () => ({
  renderCalibrationRunApprovedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/calibration-run-rejected-notification", () => ({
  renderCalibrationRunRejectedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/data-export-ready-notification", () => ({
  renderDataExportReadyNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/data-export-failed-notification", () => ({
  renderDataExportFailedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/data-upload-completed-notification", () => ({
  renderDataUploadCompletedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/data-upload-failed-notification", () => ({
  renderDataUploadFailedNotification: vi.fn(),
}));

vi.mock("@repo/transactional/render/data-upload-partly-completed-notification", () => ({
  renderDataUploadPartlyCompletedNotification: vi.fn(),
}));

// Mock analytics server
vi.mock("@repo/analytics/server", async (importOriginal) => ({
  ...(await importOriginal<typeof AnalyticsServer>()),
  initializePostHogServer: vi.fn(),
  getPostHogServerClient: vi.fn(() => null),
  shutdownPostHog: vi.fn(),
}));
