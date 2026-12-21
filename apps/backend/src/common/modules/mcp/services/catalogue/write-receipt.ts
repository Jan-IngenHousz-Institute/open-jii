import { z } from "zod";

export type WriteOutcome = "succeeded" | "partial" | "failed";

function summarize(items: boolean[]): WriteOutcome | undefined {
  if (!items.length) return undefined;
  if (items.every(Boolean)) return "succeeded";
  return items.some(Boolean) ? "partial" : "failed";
}

const single = z.object({ success: z.boolean() });
const batch = z.object({ results: z.array(single) });
const devices = z.object({
  devices: z.array(z.object({ error: z.string().nullable() })),
  groupError: z.string().nullable().optional(),
});

// Only declared receipt fields contribute. User documents can contain arbitrary
// success and error properties. Keep the validated native result unmodified.
export function writeReceipt(
  input: z.ZodType,
  output: z.ZodType,
): ((result: unknown, fields?: Record<string, unknown>) => WriteOutcome | undefined) | undefined {
  if (!(output instanceof z.ZodObject)) return;
  const { success, results, devices: rows }: Record<string, unknown> = output.shape;
  if (success instanceof z.ZodBoolean)
    return (value) => (single.parse(value).success ? "succeeded" : "failed");
  if (
    results instanceof z.ZodArray &&
    results.element instanceof z.ZodObject &&
    results.element.shape.success instanceof z.ZodBoolean
  )
    return (value) => summarize(batch.parse(value).results.map((item) => item.success));
  if (
    rows instanceof z.ZodArray &&
    rows.element instanceof z.ZodObject &&
    rows.element.shape.error instanceof z.ZodNullable
  ) {
    const group = output.shape.groupError instanceof z.ZodNullable;
    const allMembers =
      input instanceof z.ZodObject &&
      input.shape.groupId instanceof z.ZodType &&
      input.shape.deviceIds instanceof z.ZodOptional;
    return (value, fields) => {
      const receipt = devices.parse(value);
      const outcomes = receipt.devices.map((item) => item.error === null);
      if (group && receipt.groupError != null) outcomes.push(false);
      // An omitted selection targets all members, which can legitimately be zero.
      if (!outcomes.length && allMembers && fields && fields.deviceIds === undefined)
        return "succeeded";
      return summarize(outcomes);
    };
  }
}
