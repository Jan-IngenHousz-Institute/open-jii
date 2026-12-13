import { z } from "zod";

import type { SeedStockUnit } from "../rules/seed-amount.ts";

export type SeedLotAttention = "unknown" | "normal" | "low" | "used_up";

export interface SeedThresholdDefaults {
  grams: string | null;
  seeds: string | null;
}

export interface SeedPacketBalance {
  stockUnit: string;
  balance: string | null;
}

export interface SeedLotStockProjection {
  unit: SeedStockUnit | null;
  balance: string | null;
  attention: SeedLotAttention;
  threshold: string | null;
  thresholdSource: "lot" | "collection" | "none";
  thresholdEditable: boolean;
  unknownReason: "no_packets" | "mixed_units" | "unknown_balance" | null;
}

const reason = z.string().trim().min(1, "A reason is required").max(2000);

const amount = z.string().max(24).nullable();

export const seedDefaultThresholdsSchema = z
  .object({
    requestId: z.uuid(),
    grams: amount,
    seeds: amount,
    reason,
  })
  .strict();

export type SeedDefaultThresholdsInput = z.infer<typeof seedDefaultThresholdsSchema>;

export const seedLifecycleSchema = z.enum(["active", "discarded", "quarantined"]);

export const seedStockFilterSchema = z.enum(["all", "low", "used_up"]);

export type SeedStockFilter = z.infer<typeof seedStockFilterSchema>;

export const seedLotLifecycleSchema = z
  .object({
    requestId: z.uuid(),
    lotId: z.uuid(),
    lifecycle: seedLifecycleSchema,
    reason,
  })
  .strict();

export type SeedLotLifecycleInput = z.infer<typeof seedLotLifecycleSchema>;

export const seedLotThresholdSchema = z
  .object({ requestId: z.uuid(), lotId: z.uuid(), threshold: amount, reason })
  .strict();

export type SeedLotThresholdInput = z.infer<typeof seedLotThresholdSchema>;
