import { z } from "zod";

const common = {
  requestId: z.uuid(),
  occurredOn: z.iso.date(),
  stockUnit: z.enum(["grams", "seeds"]),
  amount: z.string().max(21).nullable(),
};

export const recordSeedHarvestInput = z.object({ ...common, sourceSowingId: z.uuid() }).strict();

export const recordSeedCrossInput = z
  .object({
    ...common,
    maternalLotId: z.uuid().nullable(),
    paternalLotId: z.uuid().nullable(),
  })
  .strict();

export const seedHarvestTrialInput = z.object({ trialId: z.uuid() }).strict();

export const seedGenealogyInput = z.object({ lotId: z.uuid() }).strict();
