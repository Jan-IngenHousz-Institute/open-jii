import { expect, it } from "vitest";

import { env, url } from "../../../../testing/notification-message-fixtures.ts";
import { decryptWebhook, encryptWebhook, validateWebhook } from "./webhook-secrets.server.ts";

it("encrypts with a random nonce and binds ciphertext to its channel", () => {
  const first = encryptWebhook("slack", url, env);
  expect(first).not.toContain("fixtureToken");
  expect(first).not.toBe(encryptWebhook("slack", url, env));
  expect(decryptWebhook("slack", first, env)).toBe(url);
  expect(() => decryptWebhook("discord", first, env)).toThrow("could not be decrypted");
  expect(() => decryptWebhook("slack", `${first}00`, env)).toThrow("could not be decrypted");
  expect(() =>
    decryptWebhook("slack", first, {
      NOTIFICATIONS_ENCRYPTION_KEY: "cd".repeat(32),
    }),
  ).toThrow("could not be decrypted");
  expect(() => encryptWebhook("slack", url, {})).toThrow("32-byte");
});

it.each([
  "http://hooks.slack.com/services/T/B/token",
  "https://127.0.0.1/services/T/B/token",
  "https://hooks.slack.com.evil.invalid/services/T/B/token",
  "https://user:pass@hooks.slack.com/services/T/B/token",
  "https://hooks.slack.com/services/T/B/token?redirect=elsewhere",
  "https://hooks.slack.com:444/services/T/B/token",
])("rejects unsafe webhook destination %s", (value) => {
  expect(() => validateWebhook("slack", value)).toThrow();
});
