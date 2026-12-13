import { z } from "zod";

const organizationId = z
  .string()
  .min(1)
  .refine((value) => value.trim().length > 0);
const pilotFields = {
  organizationId,
  userIds: z
    .array(
      z
        .string()
        .min(1)
        .max(200)
        .refine((value) => value.trim() === value),
    )
    .min(1)
    .max(100),
};
const pilot = z.strictObject(pilotFields);
const gateSchema = z.union([
  pilot.transform((value) => ({ mode: "pilot" as const, ...value })),
  z.strictObject({ mode: z.literal("closed") }),
  z.strictObject({ mode: z.literal("pilot"), ...pilotFields }),
  z.strictObject({ mode: z.literal("organization"), organizationId: z.uuid() }),
  z.strictObject({ mode: z.literal("approved"), organizationId: z.uuid() }),
]);
export type SeedGate = z.infer<typeof gateSchema>;

// Deployment uses the same schema but must refuse invalid input instead of closing.
export function parseSeedGateSetting(value: string): SeedGate {
  return gateSchema.parse(JSON.parse(value));
}

// One gate, including the original Equipment-user pilot JSON. Unknown input closes it.
export function seedGate(environment: Record<string, string | undefined>): SeedGate {
  try {
    return parseSeedGateSetting(environment.SEEDS_PILOT ?? "null");
  } catch {
    return { mode: "closed" };
  }
}
