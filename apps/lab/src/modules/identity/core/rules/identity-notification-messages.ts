import { formatMessage } from "../../../notifications/core/rules/notification-messages.ts";

export function formatIdentityMessage(
  message: {
    event: "openjii_account_connected" | "access_requested";
    reference: string;
  },
  origin: string,
) {
  const account = message.event === "openjii_account_connected";
  return formatMessage(
    {
      subject: `openJII Lab: ${account ? "openJII sign-in connected to your Lab account" : "New register access request"}`,
      path: account ? "/account" : "/admin/users",
      action: account
        ? "Review sign-in methods; contact the service if this was not you"
        : "View administration",
      fields: [["Reference", message.reference]],
    },
    origin,
  );
}
