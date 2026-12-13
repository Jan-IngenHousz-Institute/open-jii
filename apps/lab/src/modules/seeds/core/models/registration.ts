import { z } from "zod";

const optionalText = z
  .string()
  .max(2000)
  .nullable()
  .optional()
  .transform((v) => (v === undefined || v === null || v.trim() === "" ? null : v));
export const seedGenotypeFieldsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  aliases: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  sourceReference: optionalText,
});
export const createSeedGenotypeSchema = z.object({
  requestId: z.uuid(),
  ...seedGenotypeFieldsSchema.shape,
});
export const createSeedLotSchema = z.object({
  requestId: z.uuid(),
  genotypeId: z.uuid().nullable().default(null),
  stockUnit: z.enum(["grams", "seeds"]),
  originTrial: optionalText,
  originYear: z.number().int().min(1).max(9999).nullable().default(null),
  originSite: optionalText,
  originPlot: optionalText,
  originReplicate: optionalText,
  agreementSummary: optionalText,
  agreementUrl: z
    .union([
      z
        .url()
        .max(2000)
        .refine((v) => /^https?:\/\//i.test(v), "Use an HTTP or HTTPS document URL"),
      z.literal(""),
      z.null(),
    ])
    .optional()
    .transform((v) => v || null),
});
export type CreateSeedGenotype = z.input<typeof createSeedGenotypeSchema>;
export type CreateSeedLot = z.input<typeof createSeedLotSchema>;
