import { ORPCError, ResponseError } from "@orpc/client";
import z from "zod";

const apiError = z.object({
  code: z.string().optional(),
  message: z.string(),
});

const orpcData = z.object({
  issues: z.array(z.object({ rule: z.string(), path: z.string() })).optional(),
  code: z.string().optional(),
});

function hasBody(value: unknown): value is { body: unknown } {
  return typeof value === "object" && value !== null && "body" in value;
}

/**
 * Normalizes a thrown API error into `{ message, code? }`.
 *
 * oRPC's OpenAPILink surfaces errors two ways:
 * - A proper oRPC error carries the user message at `.message` and the app code
 *   at `.data.code` (the top-level `.code` is the HTTP-semantic oRPC code).
 * - A non-oRPC-envelope response (the better-auth guard's 401, a proxy/gateway 5xx)
 *   carries its payload in `.response.body` in v2 or `.data.body` in v1. A body without a `message` is opaque; return undefined so the
 *   caller shows its own fallback.
 *
 * The native upload endpoint throws a plain error carrying `{ body: { message, code } }`.
 */
export function parseApiError(error: unknown): { code?: string; message: string } | undefined {
  if (error instanceof ResponseError) {
    const payload = apiError.safeParse(error.response.body);
    return payload.success ? payload.data : undefined;
  }
  if (error instanceof ORPCError) {
    if (hasBody(error.data)) {
      const wrapped = apiError.safeParse(error.data.body);
      return wrapped.success ? wrapped.data : undefined;
    }
    const data = orpcData.safeParse(error.data);
    const issue = data.data?.issues?.find((i) => i.rule.startsWith("multispeq."));
    return {
      message: issue?.path ? error.message + " · " + issue.path : error.message,
      code: data.data?.code,
    };
  }

  if (typeof error === "object" && error !== null && "body" in error) {
    const result = apiError.safeParse(error.body);
    if (result.success) return result.data;
  }

  return undefined;
}
