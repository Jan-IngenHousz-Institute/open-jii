import { z } from "zod";

import { zOrganizationRorFill } from "../organization/organization.schema.ts";
import { zRorId } from "./ror-id.schema.ts";

/** One search result: enough to recognise the record, not what a link would copy. */
export const zRorSearchItem = z.object({
  rorId: zRorId,
  name: z.string(),
  location: z.string().nullable().describe('"City, Country" of the first place ROR lists'),
});

/** One ROR record as openJII shows it, with what linking may copy, in openJII's terms. */
export const zRorOrganization = zRorSearchItem.extend({
  fill: zOrganizationRorFill,
});

export const zRorSearchQuery = z.object({
  query: z
    .string()
    .trim()
    .min(2)
    .max(200)
    .describe("Name, identifier or ror.org address to search for"),
});

export const zRorSearchResults = z.object({
  organizations: z.array(zRorSearchItem).describe("At most ten active records"),
});

export const zRorIdPathParam = z.object({
  rorId: zRorId,
});

export type RorSearchItem = z.infer<typeof zRorSearchItem>;
export type RorOrganization = z.infer<typeof zRorOrganization>;
export type RorSearchQuery = z.infer<typeof zRorSearchQuery>;
export type RorSearchResults = z.infer<typeof zRorSearchResults>;
