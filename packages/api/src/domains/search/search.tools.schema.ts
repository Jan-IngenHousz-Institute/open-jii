import { z } from "zod";

import { zGlobalSearchQuery, zSearchResult } from "./search.schema.ts";

export const zSearchToolInput = z.strictObject({
  query: zGlobalSearchQuery.shape.query,
  limit: z.number().int().min(1).max(32).default(20).describe("Maximum results to return"),
});

export const zSearchToolResult = zSearchResult.extend({ url: z.url() });

export const zSearchToolOutput = z.object({ results: z.array(zSearchToolResult) });
