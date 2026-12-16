import { z } from "zod";

import { zRorId } from "../ror/ror-id.schema.ts";
import {
  PROFILE_AFFILIATION_MAX_LENGTH,
  PROFILE_EXPECTED_ITEMS_MAX,
  PROFILE_LINKS_MAX,
  PROFILE_NAME_MAX_LENGTH,
  PROFILE_NAME_MIN_LENGTH,
  PROFILE_POSITION_MAX_LENGTH,
  zExpectedText,
  zProfileCountry,
  zProfileInterests,
  zProfileLink,
  zProfileLinks,
} from "./user.schema.ts";
import type { ProfileLink } from "./user.schema.ts";

export const zOrcidImportField = z.enum([
  "name",
  "position",
  "bio",
  "affiliation",
  "country",
  "links",
  "identifiers",
  "researchInterests",
]);

const zOrcidImportName = z.string().min(PROFILE_NAME_MIN_LENGTH).max(PROFILE_NAME_MAX_LENGTH);

export const zOrcidImportRecord = z.object({
  name: z.object({ firstName: zOrcidImportName, lastName: zOrcidImportName }).nullable(),
  position: z.string().min(1).max(PROFILE_POSITION_MAX_LENGTH).nullable(),
  bio: z.string().min(1).nullable(),
  affiliation: z.string().min(1).max(PROFILE_AFFILIATION_MAX_LENGTH).nullable(),
  affiliationRor: zRorId.nullable(),
  country: zProfileCountry,
  links: zProfileLinks,
  identifiers: z
    .array(zProfileLink)
    .describe("Other researcher identifiers, each as the profile link an import would add"),
  researchInterests: zProfileInterests,
});

export const zOrcidImportNoteReason = z.enum([
  "incomplete_name",
  "too_long",
  "unknown_country",
  "left_out",
]);

export const zOrcidImportNote = z.object({
  field: zOrcidImportField,
  reason: zOrcidImportNoteReason,
  count: z.number().int().positive().optional().describe("How many entries were left out"),
  onOrcid: z.string().optional().describe("The value the record holds, when it is not offered"),
});

export const zOrcidImportPreview = z.object({
  record: zOrcidImportRecord.describe("Only values that pass openJII's own profile rules"),
  notes: z
    .array(zOrcidImportNote)
    .describe("Why a field is not offered, or how many entries of a list were left out"),
});

export const zImportFromOrcidBody = z
  .object({
    fields: z
      .array(zOrcidImportField)
      .min(1)
      .refine((fields) => new Set(fields).size === fields.length, "A field is named twice")
      .describe("The fields to import"),
    shown: zOrcidImportRecord.describe(
      "The record as the caller was shown it; the import is refused with 409 when a named field now differs",
    ),
    expectedLinks: z
      .array(z.object({ label: zExpectedText, url: zExpectedText }))
      .max(PROFILE_EXPECTED_ITEMS_MAX)
      .optional()
      .describe("The stored links the caller was shown. Required with links or identifiers"),
    expectedResearchInterests: z
      .array(zExpectedText)
      .max(PROFILE_EXPECTED_ITEMS_MAX)
      .optional()
      .describe(
        "The stored research interests the caller was shown. Required with researchInterests",
      ),
  })
  .superRefine((body, ctx) => {
    const writesLinks = body.fields.includes("links") || body.fields.includes("identifiers");
    if (writesLinks && body.expectedLinks === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "expectedLinks is required to import links or identifiers",
        path: ["expectedLinks"],
      });
    }
    if (body.fields.includes("researchInterests") && body.expectedResearchInterests === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "expectedResearchInterests is required to import research interests",
        path: ["expectedResearchInterests"],
      });
    }
  });

export const zImportFromOrcidResponse = z.object({
  importedAt: z.string().datetime(),
  fields: z.array(zOrcidImportField),
});

/**
 * The incoming links that fit beside `kept`, in order: each address once, none already kept,
 * and no more than the places `kept` leaves.
 */
function fitting(kept: ProfileLink[], incoming: ProfileLink[]): ProfileLink[] {
  const urls = new Set(kept.map((link) => link.url));
  const room = PROFILE_LINKS_MAX - kept.length;
  const added: ProfileLink[] = [];
  for (const link of incoming) {
    if (added.length >= room) break;
    if (urls.has(link.url)) continue;
    added.push(link);
    urls.add(link.url);
  }
  return added;
}

/**
 * The saved links split by row: a link whose address is one of the record's identifiers
 * belongs to Other identifiers, and Links governs the rest.
 */
export function splitSavedLinks(
  saved: ProfileLink[],
  identifiers: ProfileLink[],
): { own: ProfileLink[]; identifierLinks: ProfileLink[] } {
  const addresses = new Set(identifiers.map((identifier) => identifier.url));
  return {
    own: saved.filter((link) => !addresses.has(link.url)),
    identifierLinks: saved.filter((link) => addresses.has(link.url)),
  };
}

/**
 * The links an import writes. Saved links are never dropped for room or for a repeated address:
 * a ticked Links row replaces only the profile's own links with ORCID's websites, in ORCID's
 * order, and each saved identifier link keeps its label and goes back to the index it had, or to
 * the end of a shorter list. Other identifiers then adds the missing identifiers at the end.
 */
export function importedLinks(
  saved: ProfileLink[],
  record: Pick<OrcidImportRecord, "links" | "identifiers">,
  ticked: { links: boolean; identifiers: boolean },
): ProfileLink[] {
  if (!ticked.links) {
    return [...saved, ...(ticked.identifiers ? fitting(saved, record.identifiers) : [])];
  }
  const { identifierLinks } = splitSavedLinks(saved, record.identifiers);
  const links = fitting(identifierLinks, record.links);
  const kept = new Set(identifierLinks);
  saved.forEach((link, index) => {
    if (kept.has(link)) links.splice(Math.min(index, links.length), 0, link);
  });
  return [...links, ...(ticked.identifiers ? fitting(links, record.identifiers) : [])];
}

export type OrcidImportField = z.infer<typeof zOrcidImportField>;
export type OrcidImportRecord = z.infer<typeof zOrcidImportRecord>;
export type OrcidImportNoteReason = z.infer<typeof zOrcidImportNoteReason>;
export type OrcidImportNote = z.infer<typeof zOrcidImportNote>;
export type OrcidImportPreview = z.infer<typeof zOrcidImportPreview>;
export type ImportFromOrcidBody = z.infer<typeof zImportFromOrcidBody>;
export type ImportFromOrcidResponse = z.infer<typeof zImportFromOrcidResponse>;
