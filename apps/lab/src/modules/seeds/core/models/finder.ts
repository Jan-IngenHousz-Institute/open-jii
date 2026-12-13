import { z } from "zod";

import { observationCompatibilityKey } from "../rules/observation-compatibility.ts";
import { observationNumericFilter } from "./observation.ts";
import { seedLifecycleSchema, seedStockFilterSchema } from "./status.ts";

// Keep URL parsing nonfatal and return ordinary RPC validation failures,
// including any parser exception from the shared schema.
const observation = z
  .unknown()
  .transform((value, context) => {
    try {
      return observationNumericFilter.parse(value);
    } catch {
      context.addIssue({
        code: "custom",
        message: "Use a valid numeric observation range",
      });
      return z.NEVER;
    }
  })
  .refine((value) => {
    try {
      const [valueKind, unit] = z
        .tuple([z.enum(["number", "germination"]), z.string().max(40).nullable()])
        .parse(JSON.parse(value.compatibilityKey));
      return observationCompatibilityKey({ valueKind, unit }) === value.compatibilityKey;
    } catch {
      return false;
    }
  }, "Choose a numeric observation type and its unit");

// Origin identifiers are display text. Do not trim or parse a plot/trial label
// as a number; exact stored values must survive filtering and export.
const text = z.string().min(1).max(200);
const origin = z.string().min(1).max(2000);
const year = z.number().int().min(1).max(9999);
const fields = {
  q: text.optional(),
  genotype: z.uuid().optional(),
  trial: origin.optional(),
  year: year.optional(),
  site: origin.optional(),
  place: z.uuid().optional(),
  stock: seedStockFilterSchema.optional(),
  lifecycle: seedLifecycleSchema.optional(),
  observation: observation.optional(),
};
export const seedFinderInput = z.object(fields).strict();
export type SeedFinderInput = z.infer<typeof seedFinderInput>;

export const seedFinderSearch = z.object({
  q: fields.q.catch(undefined),
  genotype: fields.genotype.catch(undefined),
  trial: fields.trial.catch(undefined),
  year: z.coerce.number().pipe(year).optional().catch(undefined),
  site: fields.site.catch(undefined),
  place: fields.place.catch(undefined),
  stock: fields.stock.catch("all"),
  lifecycle: fields.lifecycle.catch(undefined),
  observation: fields.observation.catch(undefined),
});

export const SEED_FINDER_LIMIT = 10_000;
export const SEED_FINDER_OVERFLOW = "Too many results; narrow the filters (maximum 10,000 lots).";
