import { z } from "zod";

export const zRowRevision = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .describe("Monotonic row revision in decimal");

export const zIdempotencyKey = z.string().trim().min(1).max(128);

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
