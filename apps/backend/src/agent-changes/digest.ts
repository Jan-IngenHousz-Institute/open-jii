import { ORPCError } from "@orpc/nest";
import { createHash } from "node:crypto";

// RFC 8785 sorts keys by UTF-16 code unit. Emit members directly since JSON.stringify
// on a reconstructed object would put integer-index keys back in numeric order.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return "{" + entries.map(([k, v]) => canonical(k) + ":" + canonical(v)).join(",") + "}";
  }
  if (
    (typeof value === "number" && !Number.isFinite(value)) ||
    (typeof value === "string" && /[\uD800-\uDFFF]/u.test(value))
  ) {
    throw new ORPCError("BAD_REQUEST");
  }
  return JSON.stringify(value);
}

export function digest(value: unknown) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}
