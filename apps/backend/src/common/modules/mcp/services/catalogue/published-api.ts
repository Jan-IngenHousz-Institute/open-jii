import { getAsyncIteratorObjectSchemasDetails } from "@orpc/contract";
import type { RouterContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { openAPIErrorStatuses } from "@repo/api/shared/openapi-status";
import { isDelegable, isQuery } from "@repo/api/shared/publication";
import { MCP_SCOPES } from "@repo/mcp/tool-registry";

import { declared, invalidInput, OperationGuidance } from "../dispatch/operation-guidance";
import { contractOperations, publishSchema } from "./contract-operations";
import { wireInput } from "./wire-input";
import { writeReceipt } from "./write-receipt";

export function publishedOperations(
  router: RouterContract = contract,
  entries = contractOperations(router),
) {
  return entries.flatMap((entry) => {
    const { procedure, name, description } = entry;
    const { inputSchemas, outputSchemas } = procedure["~orpc"];
    if (!isDelegable(procedure) || getAsyncIteratorObjectSchemasDetails(outputSchemas)) return [];
    const { path, method, successStatus, outputStructure } = getOpenAPIMeta(procedure) ?? {};
    const input: unknown = inputSchemas?.[0] ?? z.strictObject({});
    let output: unknown = outputSchemas?.[0];
    let headers: z.ZodObject | undefined;
    if (outputStructure === "detailed" && output instanceof z.ZodObject) {
      const declared: unknown = output.shape.headers;
      if (declared instanceof z.ZodObject) headers = declared;
      output = output.shape.body;
    }
    if (successStatus === 204 && output instanceof z.ZodVoid) output = z.null();
    if (
      !path ||
      !method ||
      !(input instanceof z.ZodType) ||
      !(output instanceof z.ZodType) ||
      (inputSchemas?.length ?? 0) > 1 ||
      outputSchemas?.length !== 1
    )
      throw new Error("Unsupported API schema: " + name);

    const inputSchema = publishSchema(input, "input");
    const shape = z.fromJSONSchema(inputSchema);
    const project = wireInput(inputSchema);
    const outputSchema = publishSchema(output, "output");
    const response = z.fromJSONSchema(outputSchema);
    const mutation = !isQuery(procedure);
    const errorMap = z.record(z.string(), z.unknown()).parse(procedure["~orpc"].errorMap ?? {});
    const errors = new Map<string, { status: number; message?: string; data?: z.ZodType }>();
    for (const [code, status] of Object.entries(openAPIErrorStatuses)) {
      if (!Object.hasOwn(errorMap, code)) continue;
      const spec: unknown = errorMap[code];
      const declared = z
        .object({ message: z.string().optional(), data: z.instanceof(z.ZodType).optional() })
        .parse(spec);
      errors.set(code, { status, ...declared });
    }

    return [
      {
        entry,
        name,
        path,
        method,
        description,
        status: successStatus ?? 200,
        headers,
        mutation,
        inputSchema,
        outputSchema,
        receipt: mutation ? writeReceipt(input, output) : undefined,
        acceptsResult: (value: unknown) => response.safeParse(value).success,
        ...(mutation && { requiredScope: MCP_SCOPES.write }),
        /**
         * The input as it is sent, without what the contract does not know. Refuses what the
         * contract does, also by its rules that a JSON Schema cannot say.
         */
        check(fields: Record<string, unknown>) {
          const { error } = input.safeParse(fields);
          if (!error) return z.record(z.string(), z.unknown()).parse(project(fields));
          const refusal = invalidInput(inputSchema, error);
          const [{ code, message }] = error.issues;
          if (code !== "custom") throw refusal;
          throw new OperationGuidance(400, `${refusal.message} ${message}`);
        },
        async encode(fields: Record<string, unknown>) {
          // Never let an unknown field silently turn a conditional change into an unconditional one.
          if (mutation) {
            if (Object.hasOwn(fields, "idempotencyKey"))
              throw new OperationGuidance(
                400,
                "Pass idempotencyKey beside input in call_operation.",
              );
            const unsupported = ["expectedRevision", "expectedVersionId"].find(
              (key): boolean => Object.hasOwn(fields, key) && !declared(inputSchema, key),
            );
            if (unsupported)
              throw new OperationGuidance(400, `This operation does not support ${unsupported}.`);
          }
          // Check the wire shape, but let Nest alone run transforms and apply defaults.
          const parsed = shape.safeParse(fields);
          if (!parsed.success) throw invalidInput(inputSchema, parsed.error);
          return {
            method,
            ...(await entry.encode(project(fields), inputSchema)),
            noContent: successStatus === 204,
            errors,
          };
        },
      },
    ];
  });
}

export type PublishedOperation = ReturnType<typeof publishedOperations>[number];
