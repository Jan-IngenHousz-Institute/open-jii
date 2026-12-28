import { HttpException } from "@nestjs/common";
import type { z } from "zod";

/** Caller-facing instructions authored here. Never use provider text or request values. */
export class OperationGuidance extends HttpException {
  constructor(status: 400 | 403 | 404 | 409 | 413, message: string) {
    super(message, status);
  }
}

export function readRecovery(status: number) {
  if (status === 400)
    return "openJII cannot read this. Use only tables and columns that exist, written exactly as they are listed, and check the filters.";
  if (status === 413)
    return "The answer is too large. Narrow the request or choose a smaller page.";
  if (status === 504) return "The read timed out. Narrow the request and try again.";
}

// Zod paths can contain caller-supplied record keys. Only name top-level fields
// declared by the published object, including its intersection or union branches.
export function declared(schema: unknown, key: unknown): key is string {
  if (typeof key !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(key)) return false;
  if (!schema || typeof schema !== "object") return false;
  if (
    "properties" in schema &&
    schema.properties &&
    typeof schema.properties === "object" &&
    Object.hasOwn(schema.properties, key)
  )
    return true;
  const branches = [
    "allOf" in schema && schema.allOf,
    "oneOf" in schema && schema.oneOf,
    "anyOf" in schema && schema.anyOf,
  ];
  return branches.some(
    (parts) => Array.isArray(parts) && parts.some((part: unknown) => declared(part, key)),
  );
}

export function invalidInput(schema: unknown, error: z.ZodError) {
  const field = error.issues[0]?.path[0];
  return new OperationGuidance(
    400,
    declared(schema, field)
      ? `Invalid input. Check \`${field}\` against the published schema.`
      : "Invalid input. Check the published schema.",
  );
}

/** The longest request path, query included, an operation may send. */
export const MAX_OPERATION_REQUEST_BYTES = 8192;

export function checkedTarget(url: URL, schema: unknown) {
  const target = url.pathname + url.search;
  if (Buffer.byteLength(target) <= MAX_OPERATION_REQUEST_BYTES) return target;

  const sizes = new Map<string, number>();
  for (const pair of url.search.slice(1).split("&")) {
    const key = new URLSearchParams(pair).keys().next().value?.split("[", 1)[0];
    if (key) sizes.set(key, (sizes.get(key) ?? 0) + Buffer.byteLength(pair));
  }
  const [field, size] = [...sizes].sort((a, b) => b[1] - a[1])[0] ?? [];
  const hint =
    size > Buffer.byteLength(url.pathname) && declared(schema, field)
      ? `Shorten \`${field}\`.`
      : "Shorten the path or query.";
  throw new OperationGuidance(
    400,
    `Invalid input. The request URL exceeds ${MAX_OPERATION_REQUEST_BYTES} bytes. ${hint}`,
  );
}
