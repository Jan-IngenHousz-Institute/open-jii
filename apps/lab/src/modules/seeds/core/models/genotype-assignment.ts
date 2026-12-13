import { z } from "zod";

import { seedGenotypeFieldsSchema } from "./registration.ts";
export const assignSeedCrossGenotypeInput = z.strictObject({
  requestId: z.uuid(),
  lotId: z.uuid(),
  selection: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("existing"), genotypeId: z.uuid() }),
    z.strictObject({
      kind: z.literal("new"),
      genotype: seedGenotypeFieldsSchema.strict(),
    }),
  ]),
});
export const seedCrossGenotypeLotInput = z.strictObject({ lotId: z.uuid() });
