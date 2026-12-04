import type { NotificationParams } from "@repo/api/domains/notification/notification.schema";

import { EmailConfigService } from "../../../common/modules/email/services/config/config.service";
import { assertSuccess } from "../../../common/utils/fp-utils";
import { readNotificationSmtpMessage, withNotificationSmtp } from "../../../test/notification-smtp";
import { TestHarness } from "../../../test/test-harness";
import { NotificationDispatchService } from "./notification-dispatch.service";
import { NotificationOutboxWorker } from "./notification-outbox.worker";

describe("App connection email delivery", () => {
  const testApp = TestHarness.App;
  const recipientEmail = "researcher@example.com";
  const appName = "Research Notebook";
  const connectionTime = "Dec 2, 2026, 9:30 AM UTC";
  const readPermission = "Can read what you can open in openJII";
  const writePermission = "Can make changes you approve";
  const securityUrl = "http://localhost:3000/platform/account/security";
  let recipientId: string;
  let dispatch: NotificationDispatchService;
  let emailConfig: EmailConfigService;
  let worker: NotificationOutboxWorker;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    recipientId = await testApp.createTestUser({ email: recipientEmail });
    dispatch = testApp.module.get(NotificationDispatchService);
    emailConfig = testApp.module.get(EmailConfigService);
    worker = testApp.module.get(NotificationOutboxWorker);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it.each([
    ["read", {}],
    ["read and make changes", { writeAccess: "true" }],
  ] as const)("delivers a connection notice with permission to %s", async (_label, permissions) => {
    await withNotificationSmtp(emailConfig, async (received) => {
      const params: NotificationParams<"app_connected"> = {
        appName,
        connectedAt: "2026-12-02T09:30:00.000Z",
        readAccess: "true",
        ...permissions,
      };
      const queued = await dispatch.dispatch({
        type: "app_connected",
        recipientIds: [recipientId],
        params,
      });

      assertSuccess(queued);
      expect(queued.value.queued).toBe(1);
      expect(await worker.drain()).toMatchObject({ sent: 1 });
      expect(received).toHaveLength(1);
      const message = readNotificationSmtpMessage(received[0]);
      expect(message.to).toBe(recipientEmail);
      expect(message.subject).toBe("An app was connected to your openJII account");
      for (const body of [message.html, message.text.replace(/\s+/g, " ")]) {
        expect(body).toContain(appName);
        expect(body).toContain(connectionTime);
        expect(body).toContain(readPermission);
        expect(body).toContain(securityUrl);
        if (params.writeAccess) {
          expect(body).toContain(writePermission);
        } else {
          expect(body).not.toContain(writePermission);
        }
      }
      expect(message.html).toContain(`href="${securityUrl}"`);
    });
  });

  it.each([
    ["the app name", { appName }, appName],
    ["an unavailable app name", {}, "An app"],
  ] as const)("delivers a disconnect notice with %s", async (_label, params, displayedName) => {
    await withNotificationSmtp(emailConfig, async (received) => {
      const queued = await dispatch.dispatch({
        type: "app_disconnected",
        recipientIds: [recipientId],
        params,
      });

      assertSuccess(queued);
      expect(queued.value.queued).toBe(1);
      expect(await worker.drain()).toMatchObject({ sent: 1 });
      expect(received).toHaveLength(1);
      const message = readNotificationSmtpMessage(received[0]);
      expect(message.to).toBe(recipientEmail);
      expect(message.subject).toBe("An app was disconnected from your openJII account");
      expect(message.html).toContain(displayedName);
      expect(message.html).toContain("was disconnected from your openJII account.");
      expect(message.text).toContain(
        `${displayedName} was disconnected from your openJII account.`,
      );
    });
  });
});
