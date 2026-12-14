import { z } from "zod";

import { zOrganizationType } from "../organization/organization.schema.ts";
import { zRorId } from "./ror-id.schema.ts";

/**
 * One ROR record as openJII shows it. `fill` holds what linking may copy onto an
 * organization, already in openJII's terms; a null is a field ROR has no usable value for.
 */
export const zRorOrganization = z.object({
  rorId: zRorId,
  name: z.string(),
  location: z.string().nullable().describe('"City, Country" of the first place ROR lists'),
  fill: z.object({
    type: zOrganizationType.nullable(),
    location: z.string().nullable(),
    website: z.string().nullable(),
  }),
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
  organizations: z.array(zRorOrganization).describe("At most ten active records"),
});

export const zRorIdPathParam = z.object({
  rorId: zRorId,
});

export type RorOrganization = z.infer<typeof zRorOrganization>;
export type RorSearchQuery = z.infer<typeof zRorSearchQuery>;
export type RorSearchResults = z.infer<typeof zRorSearchResults>;
