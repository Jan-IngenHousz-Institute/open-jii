import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

const objectBranch = z.object({
  type: z.literal("object"),
  properties: z.record(z.string(), z.record(z.string(), z.unknown())),
  required: z.array(z.string()).default([]),
  additionalProperties: z.unknown().optional(),
});

type Branch = z.infer<typeof objectBranch>;

export class UnsupportedInputShape extends Error {}

/** Resolve only object branches. Recursive fields keep their original references. */
export function portableInput(schema: Record<string, unknown>, operationName = "MCP tool") {
  const { anyOf, oneOf, allOf, $ref, ...metadata } = schema;

  function fail(reason: string): never {
    throw new UnsupportedInputShape(`Cannot publish MCP input for ${operationName}: ${reason}.`);
  }

  if (!anyOf && !oneOf && !allOf && !$ref) {
    if (schema.type !== "object") fail("expected an object input");
    return omitImpossibleFields(schema);
  }

  // Bound both depth and total work, including repeated references to shared branches.
  let remaining = 128;
  function project(value: unknown, depth: number): Branch {
    if (depth > 16 || --remaining < 0) fail("recursive or excessively complex object shape");
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("expected object schema");
    const part = value as Record<string, unknown>;
    const operators = ["anyOf", "oneOf", "allOf", "$ref"].filter((key) => key in part);
    if (operators.length > 1 || (operators.length && "properties" in part))
      fail("mixed object and composition keywords");
    if (typeof part.$ref === "string") {
      const match = /^#\/\$defs\/([^/]+)$/.exec(part.$ref);
      const defs = schema.$defs;
      if (!match || !defs || typeof defs !== "object") fail("expected local $defs reference");
      const key = match[1].replaceAll("~1", "/").replaceAll("~0", "~");
      if (!Object.hasOwn(defs, key)) fail("unresolved $defs reference");
      return project((defs as Record<string, unknown>)[key], depth + 1);
    }
    const parts = part.anyOf ?? part.oneOf ?? part.allOf;
    if (Array.isArray(parts) && parts.length) {
      if (parts.length > remaining) fail("too many object branches");
      return combine(
        parts.map((child: unknown) => project(child, depth + 1)),
        parts === part.allOf,
      );
    }
    const result = objectBranch.safeParse(part);
    if (!result.success) fail("expected object branches");
    return result.data;
  }

  return omitImpossibleFields({ ...metadata, ...project(schema, 0) });
}

// Zod encodes optional never as a property no JSON value can satisfy.
// Keep the original schema for find_operation and server-side validation.
function omitImpossibleFields(schema: Record<string, unknown>) {
  const { properties, required } = schema;
  if (!properties || typeof properties !== "object") return schema;
  const fields = Object.entries(properties).filter(
    ([key, field]) =>
      (Array.isArray(required) && required.includes(key)) || !isDeepStrictEqual(field, { not: {} }),
  );
  return fields.length === Object.keys(properties).length
    ? schema
    : { ...schema, properties: Object.fromEntries(fields) };
}

/**
 * Some model clients reject the entire tools list for a single root union.
 * Advertise the flat set of possible arguments. Cross-field constraints stay
 * on the original operation, which validates the unmodified call.
 */
function combine(branches: Branch[], allOf: boolean): Branch {
  const names = [...new Set(branches.flatMap(({ properties }) => Object.keys(properties)))];

  function property(name: string) {
    const choices: Record<string, unknown>[] = [];
    for (const { properties } of branches) {
      if (!Object.hasOwn(properties, name)) continue;
      // A client applying a branch default (e.g. global search limit) could
      // turn valid input for a different branch into an invalid request.
      const field = { ...properties[name] };
      delete field.default;
      if (!choices.some((choice) => isDeepStrictEqual(choice, field))) choices.push(field);
    }
    // Different branches may overlap on a single field, even for oneOf.
    if (choices.length === 1) return choices[0];
    return allOf ? { allOf: choices } : { anyOf: choices };
  }

  return {
    type: "object",
    properties: Object.fromEntries(names.map((name) => [name, property(name)])),
    required: names.filter((name) =>
      allOf
        ? branches.some((branch) => branch.required.includes(name))
        : branches.every((branch) => branch.required.includes(name)),
    ),
    ...(branches.every((branch) => branch.additionalProperties === false) && {
      additionalProperties: false,
    }),
  };
}
