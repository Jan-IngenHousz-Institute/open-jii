import { render } from "@react-email/components";

import { AppConnectionNotification } from "../emails/fallbacks/app-connection-notification.tsx";

export type AppConnectionNotificationDetails =
  | {
      type: "app_connected";
      appName?: string;
      connectedAt: string;
      readAccess?: "true";
      writeAccess?: "true";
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
        permissions: [
          ...(params.readAccess === "true" ? ["Can read what you can open in openJII"] : []),
          ...(params.writeAccess === "true" ? ["Can make changes you approve"] : []),
        ],
      }
    : undefined;
  const email = AppConnectionNotification({ ...params, subject, connection });
  const html = await render(email);
  const text = await render(email, { plainText: true });
  return { html, text, subject };
}
