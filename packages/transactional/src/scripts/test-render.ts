/**
 * Renders all emails and writes the HTML output to dist/email-previews/.
 */
import { mkdirSync, writeFileSync } from "fs";
import assert from "node:assert/strict";
import { join } from "path";

import { renderAccessGrantedNotification } from "../render/access-granted-notification.ts";
import { renderApiKeyCreatedNotification } from "../render/api-key-created-notification.ts";
import { renderAppConnectionNotification } from "../render/app-connection-notification.ts";
import { renderCalibrationRunApprovedNotification } from "../render/calibration-run-approved-notification.ts";
import { renderCalibrationRunAwaitingApprovalNotification } from "../render/calibration-run-awaiting-approval-notification.ts";
import { renderCalibrationRunRejectedNotification } from "../render/calibration-run-rejected-notification.ts";
import { renderConfirmEmailOtp } from "../render/confirm-email-otp.ts";
import { renderDataExportFailedNotification } from "../render/data-export-failed-notification.ts";
import { renderDataExportReadyNotification } from "../render/data-export-ready-notification.ts";
import { renderDataUploadCompletedNotification } from "../render/data-upload-completed-notification.ts";
import { renderDataUploadFailedNotification } from "../render/data-upload-failed-notification.ts";
import { renderDataUploadPartlyCompletedNotification } from "../render/data-upload-partly-completed-notification.ts";
import { renderEmailAddressChangedNotification } from "../render/email-address-changed-notification.ts";
import { renderExperimentMadePublicNotification } from "../render/experiment-made-public-notification.ts";
import { renderJoinRequestSubmitted } from "../render/join-request-submitted.ts";
import { renderOrganizationMembershipRemoved } from "../render/organization-membership-removed.ts";
import { renderOrganizationRoleChanged } from "../render/organization-role-changed.ts";
import { renderOtpEmail } from "../render/otp-email.ts";
import { renderPasskeyAddedNotification } from "../render/passkey-added-notification.ts";
import { renderProjectTransferComplete } from "../render/project-transfer-complete.ts";
import { renderResourceDeletedNotification } from "../render/resource-deleted-notification.ts";
import { renderTransferRequestConfirmation } from "../render/transfer-request-confirmation.ts";

const outDir = join(process.cwd(), "dist/email-previews");
const host = process.env.HOST ?? "localhost";
const baseUrl = process.env.BASE_URL ?? "http://localhost:3000";

function write(
  name: string,
  { html, text, preview }: { html: string; text: string; preview: string },
): void {
  const file = join(outDir, `${name}.html`);
  const banner = `<p style="font-family:sans-serif;padding:8px 16px;"><strong>Preview:</strong> ${preview}</p>\n`;
  writeFileSync(file, banner + html);
  writeFileSync(join(outDir, `${name}.txt`), text);
  console.log(file);
}

async function main(): Promise<void> {
  mkdirSync(outDir, { recursive: true });

  write(
    "otp",
    await renderOtpEmail({
      otp: "123456",
      senderName: "openJII",
      host,
      baseUrl,
    }),
  );

  write(
    "confirm-email-otp",
    await renderConfirmEmailOtp({
      otp: "123456",
      senderName: "openJII",
      host,
      baseUrl,
    }),
  );

  write(
    "join-request-submitted",
    await renderJoinRequestSubmitted({
      host,
      baseUrl,
      experimentName: "Leaf Area Index",
      experimentUrl: `${baseUrl}/en-US/platform/experiments/123`,
      requesterName: "Jane Doe",
      message: "I measure leaf area in the north field.",
      unsubscribe: {
        categoryLabel: "Requests and invitations",
        settingsUrl: `${baseUrl}/platform/account/notifications`,
        unsubscribeUrl: `${baseUrl}/unsubscribe?token=preview-token`,
      },
    }),
  );

  write(
    "access-granted",
    await renderAccessGrantedNotification({
      host,
      baseUrl,
      resourceKind: "workbook",
      resourceName: "Leaf Area Index",
      resourceUrl: `${baseUrl}/en-US/platform/workbooks/123`,
      actor: "Jane Doe",
      role: "a collaborator who can view",
    }),
  );

  write(
    "resource-deleted",
    await renderResourceDeletedNotification({
      host,
      baseUrl,
      resourceKind: "device group",
      resourceName: "North Field Sensors",
      actor: "Jane Doe",
    }),
  );

  write(
    "organization-role-changed",
    await renderOrganizationRoleChanged({
      host,
      baseUrl,
      organizationName: "Photosynthesis Lab",
      organizationUrl: `${baseUrl}/en-US/platform/organizations/123`,
      actor: "Jane Doe",
      role: "an admin of",
    }),
  );

  write(
    "organization-membership-removed",
    await renderOrganizationMembershipRemoved({
      host,
      baseUrl,
      organizationName: "Photosynthesis Lab",
      actor: "Jane Doe",
    }),
  );

  write(
    "experiment-made-public",
    await renderExperimentMadePublicNotification({
      host,
      baseUrl,
      experimentName: "Leaf Area Index",
      experimentUrl: `${baseUrl}/en-US/platform/experiments/123`,
    }),
  );

  write(
    "api-key-created",
    await renderApiKeyCreatedNotification({
      host,
      baseUrl,
      keyName: "Field laptop",
      apiKeysUrl: `${baseUrl}/en-US/platform/account/api-keys`,
    }),
  );

  write(
    "calibration-run-awaiting-approval",
    await renderCalibrationRunAwaitingApprovalNotification({
      host,
      baseUrl,
      deviceName: "Greenhouse 3 MiniPAR",
      definitionName: "PAR sweep",
      actor: "Jane Doe",
      calibrationUrl: `${baseUrl}/en-US/platform/devices/123/calibration`,
    }),
  );

  write(
    "passkey-added",
    await renderPasskeyAddedNotification({
      host,
      baseUrl,
      passkeyName: "Google Password Manager",
      securityUrl: `${baseUrl}/en-US/platform/account/security`,
    }),
  );

  const app = {
    host,
    baseUrl,
    appName: "Research Notebook",
    securityUrl: `${baseUrl}/en-US/platform/account/security`,
  };
  const connected = await renderAppConnectionNotification({
    ...app,
    type: "app_connected",
    connectedAt: "2026-12-02T09:30:00.000Z",
    readAccess: "true",
    writeAccess: "true",
  });
  write("app-connected", { ...connected, preview: connected.subject });
  const disconnected = await renderAppConnectionNotification({ ...app, type: "app_disconnected" });
  write("app-disconnected", { ...disconnected, preview: disconnected.subject });

  for (const [fixture, appName, shortened] of [
    ["unbroken", "W".repeat(160), `${"W".repeat(31)}…`],
    ["multi-word", "Research Notebook ".repeat(9), "Research Notebook Research Note…"],
  ] as const) {
    const message = await renderAppConnectionNotification({
      ...app,
      appName,
      type: "app_disconnected",
    });
    assert.ok(message.html.includes(shortened));
    assert.ok(message.text.includes(shortened));
    assert.ok(!message.html.includes(appName.trim()));
    assert.ok(!message.text.includes(appName.trim()));
    write(`app-disconnected-${fixture}-name`, { ...message, preview: message.subject });
  }

  write(
    "calibration-run-approved",
    await renderCalibrationRunApprovedNotification({
      host,
      baseUrl,
      deviceName: "Greenhouse 3 MiniPAR",
      definitionName: "PAR sweep",
      actor: "Jane Doe",
      calibrationUrl: `${baseUrl}/en-US/platform/devices/123/calibration`,
    }),
  );

  write("email-address-changed", await renderEmailAddressChangedNotification({ host, baseUrl }));

  write(
    "passkey-added-unnamed",
    await renderPasskeyAddedNotification({
      host,
      baseUrl,
      securityUrl: `${baseUrl}/en-US/platform/account/security`,
    }),
  );

  write(
    "calibration-run-rejected",
    await renderCalibrationRunRejectedNotification({
      host,
      baseUrl,
      deviceName: "Greenhouse 3 MiniPAR",
      definitionName: "PAR sweep",
      actor: "Jane Doe",
      calibrationUrl: `${baseUrl}/en-US/platform/devices/123/calibration`,
    }),
  );

  write(
    "data-upload-completed",
    await renderDataUploadCompletedNotification({
      host,
      baseUrl,
      experimentName: "Drought trial",
      dataUrl: `${baseUrl}/en-US/platform/experiments/123/data`,
    }),
  );

  write(
    "data-upload-partly-completed",
    await renderDataUploadPartlyCompletedNotification({
      host,
      baseUrl,
      experimentName: "Drought trial",
      skippedCount: "2",
      skippedFiles: "broken.csv — could not be read\nempty.csv — no rows",
      dataUrl: `${baseUrl}/en-US/platform/experiments/123/data`,
      unsubscribe: {
        categoryLabel: "Data exports and uploads",
        settingsUrl: `${baseUrl}/platform/account/notifications`,
        unsubscribeUrl: `${baseUrl}/unsubscribe?token=preview-token`,
      },
    }),
  );

  write(
    "data-upload-failed",
    await renderDataUploadFailedNotification({
      host,
      baseUrl,
      experimentName: "Drought trial",
      tableName: "leaf_traits",
      dataUrl: `${baseUrl}/en-US/platform/experiments/123/data`,
    }),
  );

  write(
    "data-export-ready",
    await renderDataExportReadyNotification({
      host,
      baseUrl,
      experimentName: "Drought trial",
      format: "CSV",
      dataUrl: `${baseUrl}/en-US/platform/experiments/123/data`,
    }),
  );

  write(
    "data-export-failed",
    await renderDataExportFailedNotification({
      host,
      baseUrl,
      experimentName: "Drought trial",
      dataUrl: `${baseUrl}/en-US/platform/experiments/123/data`,
    }),
  );

  write(
    "transfer-complete",
    await renderProjectTransferComplete({
      host,
      baseUrl,
      experimentName: "My Experiment",
      experimentUrl: `${baseUrl}/en-US/platform/experiments/123`,
    }),
  );

  write(
    "transfer-request",
    await renderTransferRequestConfirmation({
      host,
      baseUrl,
      projectIdOld: "12345",
      projectUrlOld: "https://photosynq.org/projects/12345",
      userEmail: "researcher@example.com",
    }),
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
