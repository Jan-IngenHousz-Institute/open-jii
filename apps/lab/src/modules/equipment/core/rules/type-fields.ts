import { z } from "zod";

// A deliberately small field format, not arbitrary JSON Schema or executable validation.
const key = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,39}$/)
  .refine(
    (value) => !["constructor", "prototype", "__proto__"].includes(value),
    "Reserved field key",
  );
const definition = z
  .strictObject({
    type: z.enum(["text", "number", "boolean", "date"]),
    label: z.string().trim().min(1).max(100).optional(),
    required: z.boolean().default(false),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    maxLength: z.number().int().min(1).max(2000).optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.min !== undefined || value.max !== undefined) && value.type !== "number")
      ctx.addIssue({
        code: "custom",
        message: "min/max apply only to number fields",
      });
    if (value.min !== undefined && value.max !== undefined && value.min > value.max)
      ctx.addIssue({ code: "custom", message: "min must not exceed max" });
    if (value.maxLength !== undefined && value.type !== "text")
      ctx.addIssue({
        code: "custom",
        message: "maxLength applies only to text fields",
      });
  });
export const typeFieldSchema = z
  .record(key, definition)
  .refine((value) => Object.keys(value).length <= 20, "A type supports at most 20 fields");
export const typeFieldValues = z
  .record(key, z.union([z.string().max(2000), z.number().finite(), z.boolean()]))
  .refine((value) => Object.keys(value).length <= 20, "A unit supports at most 20 fields");
export type TypeFields = z.infer<typeof typeFieldSchema>;
export type FieldValues = z.infer<typeof typeFieldValues>;

export function validateTypeFields(schema: unknown, input: unknown): FieldValues {
  const definitions = typeFieldSchema.parse(schema);
  const values = typeFieldValues.parse(input);
  for (const name of Object.keys(values))
    if (!Object.hasOwn(definitions, name)) throw new Error(`Unknown type field: ${name}`);
  for (const [name, spec] of Object.entries(definitions)) {
    const value = values[name];
    const label = spec.label ?? name;
    if (value === undefined || value === "") {
      if (spec.required) throw new Error(`${label} is required`);
      delete values[name];
      continue;
    }
    if (spec.type === "text") {
      if (typeof value !== "string" || value.length > (spec.maxLength ?? 2000))
        throw new Error(`${label} must be text of at most ${spec.maxLength ?? 2000} characters`);
    } else if (spec.type === "number") {
      if (
        typeof value !== "number" ||
        (spec.min !== undefined && value < spec.min) ||
        (spec.max !== undefined && value > spec.max)
      )
        throw new Error(
          `${label} must be a number${spec.min !== undefined ? ` ≥ ${spec.min}` : ""}${spec.max !== undefined ? ` ≤ ${spec.max}` : ""}`,
        );
    } else if (spec.type === "boolean") {
      if (typeof value !== "boolean") throw new Error(`${label} must be true or false`);
    } else if (!z.iso.date().safeParse(value).success)
      throw new Error(`${label} must be a valid YYYY-MM-DD date`);
  }
  return values;
}
