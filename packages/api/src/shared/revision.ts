import type { OpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

export const zRowRevision = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .describe("Monotonic row revision in decimal");

export const zExpectedRevision = zRowRevision
  .optional()
  .describe(
    "Copy revision from your last read of this resource. The change is refused if the resource changed since. Leave it out to save without this check.",
  );

export const zIdempotencyKey = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);

export const staleSourceError = {
  stale_source: {
    message: "Refresh the changed resource and reapply your edit to its current revision.",
  },
};
export const idempotencyError = {
  idempotency_conflict: {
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

export const changeRequired = "Provide at least one editable field besides expectedRevision.";

/**
 * Refuses an edit without a change. Only the body's own fields count, so what a route adds to them,
 * such as its path parameters, is never taken for one.
 */
export function requireChange<S extends z.ZodObject>(body: S) {
  const { expectedRevision: _, ...edits } = body.shape;
  return body.refine(
    (input) => Object.entries(input).some(([key, value]) => key in edits && value !== undefined),
    changeRequired,
  );
}

// Refinements are not part of generated JSON Schema. Use the actual HTTP body
// fields after oRPC extracts the path parameters.
export const requireEdit: OpenAPIMeta["spec"] = (operation) => {
  const request = operation.requestBody;
  if (!request || !("content" in request)) throw new Error("Missing edit body");
  const media = request.content["application/json"];
  const schema = "schema" in media ? media.schema : undefined;
  if (!schema || typeof schema !== "object" || !("properties" in schema) || !schema.properties)
    throw new Error("Missing edit fields");
  schema.anyOf = Object.entries(schema.properties)
    // `not` marks a field that is declared only to refuse it with guidance.
    .filter(
      ([key, field]) =>
        key !== "expectedRevision" && !(typeof field === "object" && "not" in field),
    )
    .map(([field]) => ({ required: [field] }));
  request.required = true;
  request.description = changeRequired;
  return operation;
};

export const editError = {
  BAD_REQUEST: {
    message: changeRequired,
    data: z.object({ issues: z.array(z.object({ message: z.literal(changeRequired) })).min(1) }),
  },
};
