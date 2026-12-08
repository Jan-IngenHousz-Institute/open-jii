import { BadRequestException, NotFoundException } from "@nestjs/common";
import type { AnyContractProcedure } from "@orpc/contract";
import { z } from "zod";

import { contract } from "@repo/api/contract";

function read(procedure: AnyContractProcedure, description: string) {
  const { route } = procedure["~orpc"];
  const inputSchema: unknown = procedure["~orpc"].inputSchema;
  if (route.method !== "GET" || !route.path || !(inputSchema instanceof z.ZodObject)) {
    throw new Error("The operation catalogue requires a GET route with a Zod object input.");
  }
  const path = route.path;
  const params = [...path.matchAll(/\{(\w+)\}/g)].map(([, param]) => param);
  const keys = Object.keys(inputSchema.shape);
  if (keys.length !== params.length || !params.every((param) => keys.includes(param))) {
    throw new Error(`The spike supports path-only inputs: ${path}`);
  }
  const schema = inputSchema.strict();

  return {
    description: route.description ?? description,
    inputSchema: z.toJSONSchema(schema, { io: "input" }),
    path(input: unknown) {
      const parsed = schema.safeParse(input);
      if (!parsed.success) {
        const fields = z.prettifyError(parsed.error);
        throw new BadRequestException(`Invalid operation input.\n${fields}`);
      }
      return path.replace(/\{(\w+)\}/g, (_placeholder, param: string) => {
        const value = z.guid().safeParse(parsed.data[param]);
        if (!value.success) throw new BadRequestException(`Invalid ${param}`);
        return encodeURIComponent(value.data);
      });
    },
  };
}

const operations = new Map([
  [
    "experiments.getExperiment",
    read(contract.experiments.getExperiment, "Read an experiment by ID."),
  ],
  ["protocols.getProtocol", read(contract.protocols.getProtocol, "Read a protocol by ID.")],
  ["iot.getIotDevice", read(contract.iot.getIotDevice, "Read a registered IoT device by ID.")],
]);

function words(value: string) {
  return (
    value
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? []
  );
}

export function findOperations(query: string) {
  const terms = words(query);
  return [...operations].flatMap(([name, { description, inputSchema }]) => {
    const index = words(`${name} ${description}`);
    return terms.length > 0 && terms.every((term) => index.some((word) => word.startsWith(term)))
      ? [{ name, description, inputSchema }]
      : [];
  });
}

export function operationPath(name: string, input: unknown): string {
  const operation = operations.get(name);
  if (!operation) throw new NotFoundException("Unknown read operation.");
  return operation.path(input);
}
