import { render } from "@react-email/components";

import { oauthPermissions } from "@repo/api/domains/notification/app-connection-permissions";
import common from "@repo/i18n/locales/en-US/common.json" with { type: "json" };
import notifications from "@repo/i18n/locales/en-US/notifications.json" with { type: "json" };

import { AppConnectionNotification } from "../emails/fallbacks/app-connection-notification.tsx";

export type AppConnectionNotificationDetails =
  | {
      type: "app_connected";
      appName?: string;
      connectedAt: string;
      readAccess?: "true";
      writeAccess?: "true";
      grantedScopes?: string;
      addedScopes?: string;
    }
  | { type: "app_disconnected"; appName?: string };

type RenderAppConnectionNotificationParams = AppConnectionNotificationDetails & {
  host: string;
  baseUrl: string;
  securityUrl: string;
};

const dateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export async function renderAppConnectionNotification(
  params: RenderAppConnectionNotificationParams,
) {
  const connected = params.type === "app_connected";
  const subject = connected
    ? "An app was connected to your openJII account"
    : "An app was disconnected from your openJII account";
  const connection = connected
    ? {
        time: `${dateFormat.format(new Date(params.connectedAt))} UTC`,
        permissions:
          params.grantedScopes !== undefined
            ? oauthPermissions(params.grantedScopes, params.addedScopes).map(({ key, added }) => {
                const permission = common.auth.consent[key];
                return added
                  ? common.auth.consent.newPermission.replace("{{permission}}", permission)
                  : permission;
              })
            : [
                ...(params.readAccess === "true" ? [notifications.appPermissions.read] : []),
                ...(params.writeAccess === "true" ? [notifications.appPermissions.write] : []),
              ],
      }
    : undefined;
  const email = AppConnectionNotification({ ...params, subject, connection });
  const html = await render(email);
  const text = await render(email, { plainText: true });
  return { html, text, subject };
}
