import { z } from "zod";

export const seedHistoryFilter = z.enum(["all", "stock", "moves", "observations"]);

export type SeedHistoryFilter = z.infer<typeof seedHistoryFilter>;

export const seedHistoryInput = z.object({ lotId: z.uuid() }).strict();

export const seedHistorySearch = z.object({
  history: seedHistoryFilter.default("all").catch("all"),
});

export interface SeedHistoryEvent {
  id: string;
  sequence: number;
  createdAt: Date;
  actorName: string;
  title: string;
  category: "stock" | "moves" | "observations" | "other";
  correctsId: string | null;
  reason: string | null;
  genotypeAssignment?: {
    id: string;
    code: string;
    name: string;
    createdGenotype: boolean;
  } | null;
  trial: { id: string; code: string; plot: string; replicate: string } | null;
  packet: { id: string; code: string } | null;
  move: { from: string; to: string } | null;
  stock: {
    delta: string;
    before: string | null;
    after: string;
    unit: "grams" | "seeds";
  } | null;
}
