import { createHash } from "node:crypto";

export function registrationPayloadHash(value: object) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
