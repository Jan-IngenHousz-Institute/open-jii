import { createHash } from "node:crypto";

// openJII operator IDs are random UUIDs. Hashes have no account mapping and a
// dictionary search is not practical over that space. They remain restricted
// suppression evidence, not a claim that all retained data is anonymous.
export function operatorIdentifierHash(value: string) {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}
