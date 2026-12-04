import { z } from "zod";

import { zGlobalSearchQuery, zSearchResultType } from "./search.schema.ts";

export const zSearchToolInput = z.strictObject({
  query: zGlobalSearchQuery.shape.query,
  limit: z.number().int().min(1).max(32).default(20).describe("Maximum results to return"),
});

export const zSearchToolResult = z.object({
  type: zSearchResultType,
  id: z.guid(),
  title: z.string(),
  subtitle: z.string().nullable(),
  meta: z.string().nullable(),
  parent: z
    .object({
      type: z.literal("experiment"),
      id: z.guid(),
      title: z.string(),
    })
    .nullable(),
  url: z.url(),
});

export const zSearchToolOutput = z.object({ results: z.array(zSearchToolResult) });
