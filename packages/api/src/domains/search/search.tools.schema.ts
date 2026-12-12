import { z } from "zod";

import { zGlobalSearchQuery, zSearchResult, zSearchTypes } from "./search.schema.ts";

export const zSearchToolInput = z.strictObject({
  query: zGlobalSearchQuery.shape.query,
  sort: zGlobalSearchQuery.shape.sort,
  types: zSearchTypes.optional().describe("Only search these resource kinds"),
  excludeTypes: zSearchTypes.optional().describe("Exclude these kinds even if included in types"),
  limit: z.number().int().min(1).max(32).default(20).describe("Maximum results to return"),
});

export const zSearchToolResult = zSearchResult.extend({ url: z.url() });

export const zSearchToolOutput = z.object({ results: z.array(zSearchToolResult) });
