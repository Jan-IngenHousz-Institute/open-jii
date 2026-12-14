import { createSerializationAdapter } from "@tanstack/react-router";

import { isAdministrationRefusal } from "../modules/identity/core/rules/administration-messages.ts";

export const adminRefusal = "Administrators only";
export const seedAccessMessages = [
  "Connect your openJII account to use Seeds",
  "Sign in to your connected openJII account to use Seeds",
  "openJII is unavailable. Please retry Seeds",
  "Seeds requires current JII organization membership",
  "Seed access expired. Please retry Seeds",
];

// Router includes loader errors in the HTML used for hydration, even with a custom error page.
export const pageErrors = createSerializationAdapter({
  key: "PageError",
  test: (value): value is Error => value instanceof Error,
  toSerializable: ({ message }) =>
    message === adminRefusal ||
    isAdministrationRefusal(message) ||
    seedAccessMessages.includes(message)
      ? message
      : "",
  fromSerializable: (message: string) => new Error(message),
});
