import { BadRequestException } from "@nestjs/common";
import { z } from "zod";

type Schema = z.core.JSONSchema.JSONSchema;

// Zod's input JSON Schema permits extra properties on ordinary objects, whereas
// native Zod objects strip them. Project the supplied wire values after validation.
// Parsing the application schema here would run its transforms and defaults again.
export function wireInput(root: Schema) {
  const validators = new WeakMap<Schema, z.ZodType>();

  function matches(branch: Schema, value: unknown) {
    let validator = validators.get(branch);
    if (!validator) {
      validator = z.fromJSONSchema({ ...branch, $defs: root.$defs });
      validators.set(branch, validator);
    }
    return validator.safeParse(value).success;
  }

  function select(schema: Schema | boolean, value: unknown): unknown {
    if (typeof schema === "boolean" || value === null || typeof value !== "object") return value;
    if (schema.$ref) {
      const key = schema.$ref.slice("#/$defs/".length);
      const target = schema.$ref === "#" ? root : root.$defs?.[key];
      if (!target) throw new BadRequestException();
      return select(target, value);
    }
    const branches = schema.oneOf ?? schema.anyOf;
    if (branches) {
      const branch = branches.find((candidate) => matches(candidate, value));
      if (!branch) throw new BadRequestException();
      return select(branch, value);
    }
    if (Array.isArray(value)) {
      const { items } = schema;
      return items && !Array.isArray(items) ? value.map((item) => select(items, item)) : value;
    }
    if (!schema.properties && schema.additionalProperties === undefined) return value;
    const properties = schema.properties ?? {};
    const fields = Object.entries(value).flatMap(([key, field]) => {
      const declared = Object.hasOwn(properties, key)
        ? properties[key]
        : schema.additionalProperties;
      return declared ? [[key, select(declared, field)]] : [];
    });
    return Object.fromEntries(fields);
  }

  return (fields: Record<string, unknown>) => select(root, fields);
}
