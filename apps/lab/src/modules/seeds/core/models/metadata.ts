import { z } from "zod";

export const seedMetadataFields = [
  "plot_id",
  "lot_code",
  "sowing_state",
  "genotype_code",
  "genotype",
  "origin_trial",
  "origin_year",
  "origin_site",
  "origin_plot",
  "origin_replicate",
  "sowing_date",
  "trial_code",
  "replicate",
] as const;

export type SeedMetadataField = (typeof seedMetadataFields)[number];

export const seedMetadataLabels: Record<SeedMetadataField, string> = {
  plot_id: "Plot identifier",
  lot_code: "Lot code",
  sowing_state: "Sowing state",
  genotype_code: "Genotype code",
  genotype: "Genotype",
  origin_trial: "Origin trial",
  origin_year: "Origin year",
  origin_site: "Origin site",
  origin_plot: "Origin plot",
  origin_replicate: "Origin replicate",
  sowing_date: "Sowing date",
  trial_code: "Trial code",
  replicate: "Replicate",
};

export const minimalMetadataFields: SeedMetadataField[] = ["plot_id", "lot_code", "sowing_state"];

export const scientificMetadataFields = seedMetadataFields.filter(
  (key) => key !== "trial_code" && key !== "replicate",
);

export const MAX_METADATA_PLOTS = 5000;

export const MAX_METADATA_TEXT_BYTES = 2_000_000;

export const MAX_METADATA_WORKBOOK_BYTES = 4_000_000;

export const METADATA_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const seedMetadataSelectionSchema = z
  .array(z.enum(seedMetadataFields))
  .min(3)
  .max(seedMetadataFields.length)
  .refine(
    (value) =>
      new Set(value).size === value.length &&
      minimalMetadataFields.every((key) => value.includes(key)),
  );

export const metadataTrialInput = z.object({ trialId: z.uuid() }).strict();

export const prepareSeedMetadataInput = z
  .object({
    requestId: z.uuid(),
    trialId: z.uuid(),
    fields: seedMetadataSelectionSchema,
  })
  .strict();

export const seedMetadataHistoryInput = z
  .object({
    trialId: z.uuid(),
    cursor: z.object({ createdAt: z.iso.datetime(), id: z.uuid() }).strict().optional(),
  })
  .strict();

export const metadataExclusionReasons = {
  reused: "Plot reused across sowings; openJII can’t tell which readings belong to which lot.",
  unconfirmed: "No confirmed sowing.",
} as const;
