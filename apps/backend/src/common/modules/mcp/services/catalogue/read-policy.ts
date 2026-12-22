import { getAsyncIteratorObjectSchemasDetails } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { zAgentSearchInput, zAgentSearchOutput } from "@repo/api/domains/search/search.contract";
import { zBasicRead } from "@repo/api/shared/basic-read";

import type { ContractOperation } from "./contract-operations";

function objectInput(schema: unknown): schema is z.ZodType {
  if (schema instanceof z.ZodIntersection)
    return objectInput(schema.def.left) && objectInput(schema.def.right);
  return schema instanceof z.ZodObject || schema instanceof z.ZodDiscriminatedUnion;
}

// The device collection in the full API includes certificate and broker metadata.
const search = {
  procedure: contract.search.globalSearch,
  input: zAgentSearchInput,
  output: zAgentSearchOutput,
};

export function readPolicy({ procedure }: ContractOperation) {
  const route = getOpenAPIMeta(procedure) ?? {};
  const meta = procedure["~orpc"].meta;
  if (!route.path || !/^\/api\/v1(?:\/(?:[a-z][a-z0-9-]*|\{\w+\}))+$/.test(route.path))
    return "Unsupported route template";
  if (getAsyncIteratorObjectSchemasDetails(procedure["~orpc"].outputSchemas))
    return "Streaming response";
  const query = route.method === "POST" && "query" in meta && meta.query === true;
  if (route.method !== "GET" && !query) return "Non-GET operation";
  if (!("basicRead" in meta)) return "Not approved for basic reads";
  const declared = zBasicRead.safeParse(meta.basicRead);
  if (!declared.success) return "Invalid basic read declaration";
  const { description, projection } = declared.data;
  if (Boolean(route.deprecated) !== (projection === "legacy")) return "Superseded collection";
  // Unknown metadata can change resource, effect or transport semantics.
  if (
    Object.keys(meta).some(
      (key) => key !== "~openapi" && key !== "basicRead" && !(query && key === "query"),
    )
  )
    return "Unsupported procedure metadata";
  if (projection && projection !== "legacy") return { description, projection };
  if (route.method !== "GET") return "Non-GET operation";
  if (procedure === search.procedure) return { ...search, description };
  const { inputSchemas, outputSchemas } = procedure["~orpc"];
  if ((inputSchemas?.length ?? 0) > 1 || outputSchemas?.length !== 1)
    return "Unsupported schema pipeline";
  const input: unknown = inputSchemas?.[0];
  let output: unknown = outputSchemas[0];
  if (route.outputStructure === "detailed" && output instanceof z.ZodObject)
    output = output.shape.body;
  if (route.inputStructure === "detailed" || (input !== undefined && !objectInput(input)))
    return "Unsupported GET encoding";
  if (
    !(output instanceof z.ZodObject || output instanceof z.ZodArray || output instanceof z.ZodUnion)
  )
    return "Unsupported response schema";
  return { input: input ?? z.strictObject({}), output, description };
}

// Walk only field names, including nested array and union members. Descriptions
// are documentation and must never influence disclosure.
export function protectedFields(schema: unknown, input: boolean): boolean {
  if (!schema || typeof schema !== "object") return false;
  const fields: unknown = "properties" in schema ? schema.properties : undefined;
  if (
    fields &&
    typeof fields === "object" &&
    Object.keys(fields).some(
      (field) =>
        /(?:password|secret|credential|token|privatekey|accesskey|apikey|authorization|certificate|broker|thingarn|thingname|serialnumber|email|signedurl|downloadurl|joincode|sessionid|ipaddress|^script$)/i.test(
          field.replaceAll("_", ""),
        ) ||
        (input && /^(?:userId|sessionRole|activeOrganizationId|role)$/.test(field)),
    )
  )
    return true;
  return Object.values(schema).some((part: unknown) => protectedFields(part, input));
}
