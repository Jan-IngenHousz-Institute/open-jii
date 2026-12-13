import { z } from "zod";

const id = z.uuid();

const text = z.string().trim().min(1).max(200);

// Labels and replicates are literal matching keys: never trim or coerce them.
const label = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => v.trim().length > 0, "A plot label is required");

const date = z.iso.date();

const command = { requestId: id };

const trialFields = {
  name: text,
  season: text,
  site: text,
  experimentReference: z.string().trim().min(1).max(500).nullable(),
};

export const createSeedTrialInput = z.object({ ...command, ...trialFields }).strict();

export const updateSeedTrialInput = z.object({ ...command, ...trialFields, trialId: id }).strict();

export const seedTrialIdInput = z.object({ trialId: id }).strict();

export const seedLotTrialsInput = z.object({ lotId: id }).strict();

export const saveSeedDraftInput = z
  .object({
    ...command,
    trialId: id,
    draftId: id.nullable(),
    version: id.nullable(),
    identifier: label,
    replicate: z.string().max(200),
    packetId: id,
    unit: z.enum(["grams", "seeds"]),
    amount: z.string().min(1).max(21),
    sownOn: date,
  })
  .strict();

export type SeedSowingDraftInput = z.infer<typeof saveSeedDraftInput>;

export const removeSeedDraftInput = z
  .object({ ...command, trialId: id, draftId: id, version: id })
  .strict();

export const confirmSeedSowingsInput = z
  .object({
    ...command,
    trialId: id,
    drafts: z
      .array(z.object({ draftId: id, version: id }).strict())
      .min(1)
      .max(200),
  })
  .strict()
  .refine(
    (v) => new Set(v.drafts.map((d) => d.draftId)).size === v.drafts.length,
    "Select each draft once",
  );

export const cancelSeedSowingInput = z
  .object({
    ...command,
    sowingId: id,
    returnedAmount: z.string().min(1).max(21),
    reason: z.string().trim().min(1).max(2000),
  })
  .strict();
