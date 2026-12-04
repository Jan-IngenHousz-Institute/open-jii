import { z } from "zod";

import { DEFAULT_PAGE_SIZE, zPaginated, zResourceScope } from "../../shared/listing.ts";
import { zExperimentStatus, zExperimentVisibility } from "./experiment.schema.ts";

export const zListExperimentsToolInput = z.strictObject({
  scope: zResourceScope.default("all").describe("All readable experiments or only related ones"),
  search: z.string().trim().min(1).max(200).optional().describe("Search the experiment list"),
  page: z.number().int().min(1).default(1).describe("Page number, starting at 1"),
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(DEFAULT_PAGE_SIZE)
    .describe("Experiments per page"),
});

export const zExperimentToolSummary = z.object({
  id: z.guid(),
  name: z.string(),
  status: zExperimentStatus,
  visibility: zExperimentVisibility,
  url: z.url(),
});

export const zListExperimentsToolOutput = zPaginated(zExperimentToolSummary);

// The shared access guard validates the ID and returns the same refusal as REST.
export const zGetExperimentToolInput = z.strictObject({
  id: z.string().describe("ID of the experiment").meta({ format: "uuid" }),
});

export const zGetExperimentToolOutput = zExperimentToolSummary.extend({
  description: z.string().nullable(),
  owner: z.object({
    id: z.guid().nullable(),
    name: z.string().nullable(),
  }),
});
