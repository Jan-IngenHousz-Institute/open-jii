import { z } from "zod";

export const zRowRevision = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .describe("Monotonic row revision in decimal");

export const zIdempotencyKey = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);

export const staleSourceError = {
  stale_source: {
    status: 409,
    message: "Refresh the changed resource and reapply your edit to its current revision.",
  },
};
export const idempotencyError = {
  idempotency_conflict: {
    status: 409,
    message: "This key already identifies a different request. Use a new key for a new action.",
  },
};

// Zod strips unknown fields by default. A caller relying on an unsupported write
// precondition must get a refusal before the handler can change anything.
export function withoutUnsupportedWriteOptions<S extends z.ZodObject>(schema: S) {
  return z.preprocess((value: z.input<S>, ctx) => {
    const raw: unknown = value;
    if (raw !== null && typeof raw === "object") {
      for (const key of ["idempotencyKey", "expectedRevision", "expectedVersionId"]) {
        if (key in raw && !(key in schema.shape)) {
          ctx.addIssue({ code: "custom", path: [key], message: "Unsupported REST write option" });
        }
      }
    }
    return value;
  }, schema);
}
