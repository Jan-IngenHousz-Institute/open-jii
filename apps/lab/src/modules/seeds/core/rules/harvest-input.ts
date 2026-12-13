import type { z } from "zod";

import { SeedError } from "../models/seed-error.ts";

export function seedHarvestInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new SeedError("Check the harvest date, parents, amount and unit.");
  return parsed.data;
}
