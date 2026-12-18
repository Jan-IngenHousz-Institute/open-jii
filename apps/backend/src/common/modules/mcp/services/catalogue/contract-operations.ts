import type { AnyProcedureContract, RouterContract } from "@orpc/contract";
import { walkProcedureContractsSync } from "@orpc/server";
import { z } from "zod";

import { contract } from "@repo/api/contract";

export interface ContractOperation {
  name: string;
  keys: string[];
  procedure: AnyProcedureContract;
}

/** Traverse the same router as OpenAPI. A nested namespace is part of the operation id. */
export function contractOperations(router: RouterContract = contract): ContractOperation[] {
  const operations: ContractOperation[] = [];
  walkProcedureContractsSync(router, (procedure, keys) => {
    operations.push({ keys, name: keys.join("."), procedure });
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
