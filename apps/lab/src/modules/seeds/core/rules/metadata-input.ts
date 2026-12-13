import type { z } from "zod";

import { SeedError } from "../models/seed-error.ts";

export function metadataInput<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new SeedError("Check the trial and metadata fields.");
  return parsed.data;
}
