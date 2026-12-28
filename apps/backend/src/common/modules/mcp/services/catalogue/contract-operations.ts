import type { AnyProcedureContract, RouterContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { OpenAPILinkCodec } from "@orpc/openapi/standard";
import { walkProcedureContractsSync } from "@orpc/server";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { zBasicRead } from "@repo/api/shared/basic-read";

import { checkedTarget, OperationGuidance } from "../dispatch/operation-guidance";

export interface ContractOperation {
  name: string;
  keys: string[];
  procedure: AnyProcedureContract;
  /** What it does in a few words, for people. */
  label: string;
  description: string;
  encode(
    data: unknown,
    schema: Record<string, unknown>,
  ): Promise<{ path: string; body: string | undefined }>;
}

/** Traverse the same router as OpenAPI. A nested namespace is part of the operation id. */
export function contractOperations(router: RouterContract = contract): ContractOperation[] {
  const codec = new OpenAPILinkCodec<Record<string, never>>(router);
  const operations: ContractOperation[] = [];
  walkProcedureContractsSync(router, (procedure, keys) => {
    const { method, path, summary, description } = getOpenAPIMeta(procedure) ?? {};
    const meta = procedure["~orpc"].meta;
    const basic = zBasicRead.safeParse("basicRead" in meta ? meta.basicRead : undefined);
    const label = summary ?? keys[keys.length - 1].replace(/([a-z0-9])([A-Z])/g, "$1 $2");
    const pattern =
      path &&
      new RegExp(
        "^" +
          path
            .split(/\{[^}]+\}/)
            .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
            .join("[^/]+") +
          "$",
      );
    operations.push({
      async encode(data, schema) {
        const encoded = await codec
          .encodeInput(data, keys, { context: {} })
          .catch((error: unknown) => {
            if (
              error instanceof TypeError &&
              (error.message.startsWith('Path params cannot form "." or ".." segments') ||
                /^Path param "[^"]+" cannot be empty /.test(error.message))
            )
              throw new OperationGuidance(400, "Invalid input. Check the request path.");
            throw error;
          });
        const url = new URL(String(encoded.url), "http://127.0.0.1");
        if (!pattern || encoded.method !== method || url.origin !== "http://127.0.0.1" || url.hash)
          throw new Error("Invalid operation target.");
        if (!pattern.test(url.pathname)) {
          throw new OperationGuidance(400, "Invalid input. Check the request path.");
        }
        return { path: checkedTarget(url, schema), body: JSON.stringify(encoded.body) };
      },
      keys,
      name: keys.join("."),
      procedure,
      label,
      description:
        basic.success && (!basic.data.projection || basic.data.projection === "legacy")
          ? basic.data.description
          : [label, description ?? `${method} ${path}`].join(". "),
    });
  });
  return operations;
}

export function publishSchema(schema: z.ZodType, io: "input" | "output"): Record<string, unknown> {
  return z.toJSONSchema(schema, {
    io,
    override({ zodSchema, jsonSchema }) {
      if (io === "output" && zodSchema instanceof z.ZodUnknown)
        jsonSchema.description ??= "Opaque JSON value. Its structure is not guaranteed.";
      // Zod emits both the GUID pattern and the stricter UUID format. Only the pattern applies.
      if ("format" in zodSchema && zodSchema.format === "guid") delete jsonSchema.format;
    },
  });
}
