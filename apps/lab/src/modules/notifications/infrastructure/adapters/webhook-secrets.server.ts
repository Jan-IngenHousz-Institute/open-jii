import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import type { Channel } from "../../core/models/notification.ts";

type Environment = Record<string, string | undefined>;
function encryptionKey(environment: Environment) {
  const value = environment.NOTIFICATIONS_ENCRYPTION_KEY ?? "";
  if (!/^[a-fA-F0-9]{64}$/.test(value))
    throw new Error("Notification encryption needs a 32-byte hex key");
  return Buffer.from(value, "hex");
}
export function validateWebhook(channel: Channel, value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Enter a valid webhook URL");
  }
  const valid =
    channel === "slack"
      ? url.hostname === "hooks.slack.com" &&
        /^\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/.test(url.pathname)
      : channel === "discord" &&
        url.hostname === "discord.com" &&
        /^\/api\/webhooks\/[0-9]+\/[A-Za-z0-9_-]+$/.test(url.pathname);
  if (
    !valid ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("Use an HTTPS incoming webhook from Slack or Discord");
  return url.toString();
}
export function encryptWebhook(channel: Channel, value: string, environment: Environment) {
  const normalized = validateWebhook(channel, value);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(environment), iv);
  cipher.setAAD(Buffer.from(channel));
  const ciphertext = Buffer.concat([cipher.update(normalized, "utf8"), cipher.final()]);
  return [
    "v1",
    iv.toString("hex"),
    cipher.getAuthTag().toString("hex"),
    ciphertext.toString("hex"),
  ].join(":");
}
export function decryptWebhook(channel: Channel, value: string, environment: Environment) {
  try {
    const [version, iv, tag, ciphertext] = value.split(":");
    if (version !== "v1" || !iv || !tag || !ciphertext) throw new Error();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(environment),
      Buffer.from(iv, "hex"),
    );
    decipher.setAAD(Buffer.from(channel));
    decipher.setAuthTag(Buffer.from(tag, "hex"));
    return validateWebhook(
      channel,
      Buffer.concat([decipher.update(Buffer.from(ciphertext, "hex")), decipher.final()]).toString(
        "utf8",
      ),
    );
  } catch {
    throw new Error("Notification webhook could not be decrypted");
  }
}
