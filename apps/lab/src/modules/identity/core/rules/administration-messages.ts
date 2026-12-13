export type AdministrationRefusal =
  | "disabled"
  | "unconnected"
  | "signed-out"
  | "nonmember"
  | "unavailable";

// Shown to the refused administrator, on the server and in the admin pages.
export const administrationMessages: Record<AdministrationRefusal, string> = {
  disabled:
    "Administration requires openJII sign-in, which is not enabled. Ordinary use continues.",
  unconnected:
    "Administration requires a connected openJII account. Connect openJII on your account page, then try again.",
  "signed-out":
    "Administration requires a current openJII sign-in as your connected account. Sign in to openJII, then try again.",
  nonmember:
    "Administration requires current JII organization membership on openJII. Ordinary use continues.",
  unavailable:
    "openJII is unavailable, so administration is paused. Ordinary use continues; try again later.",
};
export function isAdministrationRefusal(message: string) {
  return Object.values(administrationMessages).includes(message);
}
