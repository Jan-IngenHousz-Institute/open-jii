import { z } from "zod";

export const SEED_LABEL_LIMIT = 250;

export const seedLabelCode = z.string().regex(/^S[0-9A-HJKMNP-TV-Z]{8}$/);

export const seedLabelPacketIds = z.array(z.uuid()).max(SEED_LABEL_LIMIT);

export const seedLabelSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("lot"), id: z.uuid() }).strict(),
  z.object({ kind: z.literal("genotype"), id: z.uuid() }).strict(),
  z
    .object({
      kind: z.literal("packets"),
      packetIds: seedLabelPacketIds.min(1),
    })
    .strict(),
]);

export type SeedLabelSource = z.infer<typeof seedLabelSource>;

export interface SeedLabel {
  packetId: string;
  packetCode: string;
  labelCode: string;
  scanText: string;
  lot: { id: string; code: string };
  genotype: { code: string; name: string } | null;
  originPlot: string | null;
}
