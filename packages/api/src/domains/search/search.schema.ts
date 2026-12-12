import { z } from "zod";

import { zListSort } from "../../shared/listing.ts";

/** Entity types surfaced by global search (users are intentionally excluded — no profile page). */
export const zSearchResultType = z.enum([
  "experiment",
  "protocol",
  "macro",
  "workbook",
  "calibration_definition",
  "organization",
  "device",
  "dashboard",
  "visualization",
]);

export const zSearchTypes = z.array(zSearchResultType).min(1).max(zSearchResultType.options.length);
const zTypeFilter = z.union([zSearchTypes, zSearchResultType.transform((value) => [value])]);

/** Query params for global cross-entity search. */
export const zGlobalSearchQuery = z.strictObject({
  view: z.literal("global").optional(),
  sort: zListSort(z.enum(["name"]))
    .max(1)
    .optional()
    .describe("Sort by display name across resource kinds. Defaults to relevance."),
  query: z.string().trim().min(1).max(200).describe("Search term"),
  types: zTypeFilter.optional().describe("Only search these resource kinds"),
  excludeTypes: zTypeFilter.optional().describe("Omit these kinds even when included in types"),
  // The backend overfetches `limit` per entity type and merges by score, so this also bounds the
  // heaviest query the palette can issue (9 types x limit candidate rows).
  limit: z.coerce.number().int().min(1).max(32).optional().default(20),
});

/** A single normalized, ranked search result. */
export const zSearchResult = z.object({
  type: zSearchResultType,
  id: z.string().guid(),
  title: z.string(),
  subtitle: z.string().nullable(),
  /**
   * Short type-specific label shown beside the title (e.g. a macro's language, a protocol's
   * sensor family or an organization's type). `null` when the type has no such label
   * (experiments, workbooks) or when the row leaves it unset (organizations).
   */
  meta: z.string().nullable(),
  parent: z
    .object({
      type: z.literal("experiment"),
      id: z.string().guid(),
      title: z.string(),
    })
    .nullable(),
});

/** Flat, cross-type relevance-ordered results. The client groups by `type` for display. */
export const zGlobalSearchResponse = z.object({
  results: z.array(zSearchResult),
});

export const zSearchErrorResponse = z.object({
  message: z.string(),
  statusCode: z.number(),
});

export type GlobalSearchQuery = z.infer<typeof zGlobalSearchQuery>;
export type SearchResultType = z.infer<typeof zSearchResultType>;
export type SearchResult = z.infer<typeof zSearchResult>;
export type GlobalSearchResponse = z.infer<typeof zGlobalSearchResponse>;
export type SearchErrorResponse = z.infer<typeof zSearchErrorResponse>;
