import { BadRequestException } from "@nestjs/common";
import { getAsyncIteratorObjectSchemasDetails } from "@orpc/contract";
import type { RouterContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { OpenAPILinkCodec } from "@orpc/openapi/standard";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { openAPIErrorStatuses } from "@repo/api/shared/openapi-status";
import { isPublished, isQuery } from "@repo/api/shared/publication";
import { MCP_SCOPES } from "@repo/mcp/tool-registry";

import {
  checkedTarget,
  declared,
  invalidInput,
  OperationGuidance,
} from "../dispatch/operation-guidance";
import { contractOperations, publishSchema } from "./contract-operations";
import { wireInput } from "./wire-input";
import { writeReceipt } from "./write-receipt";

export function publishedOperations(
  router: RouterContract = contract,
  entries = contractOperations(router),
) {
  const codec = new OpenAPILinkCodec<Record<string, never>>(router);
  return entries.flatMap(({ procedure, name, keys, description }) => {
    const { inputSchemas, outputSchemas } = procedure["~orpc"];
    if (!isPublished(procedure) || getAsyncIteratorObjectSchemasDetails(outputSchemas)) return [];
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
    const pattern = new RegExp(
      "^" +
        path
          .split(/\{[^}]+\}/)
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
          .join("[^/]+") +
        "$",
    );
    const mutation = !isQuery(procedure);
    const errorMap: unknown = procedure["~orpc"].errorMap;
    const errors = new Map(
      Object.entries(openAPIErrorStatuses).filter(([code]) => Object.hasOwn(errorMap ?? {}, code)),
    );

    return [
      {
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
          const encoded = await codec.encodeInput(project(fields), keys, { context: {} });
          const url = new URL(String(encoded.url), "http://127.0.0.1");
          if (
            encoded.method !== method ||
            url.origin !== "http://127.0.0.1" ||
            url.hash ||
            !pattern.test(url.pathname)
          )
            throw new BadRequestException();
          return {
            method,
            path: checkedTarget(url, inputSchema),
            body: JSON.stringify(encoded.body),
            noContent: successStatus === 204,
            errors,
          };
        },
      },
    ];
  });
}

export type PublishedOperation = ReturnType<typeof publishedOperations>[number];
