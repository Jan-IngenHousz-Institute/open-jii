import { z } from "zod";

import type {
  OrcidImportNote,
  OrcidImportRecord,
} from "@repo/api/domains/user/orcid-import.schema";

// Only the shapes the mapping reads are required; ORCID's other keys are let through and dropped.
const zOrcidValue = z.object({ value: z.string().nullish() }).nullish();

/** The subset of ORCID v3.0's `/{iD}/person` answer this module reads. */
const zPersonFields = z.object({
  name: z.object({ "given-names": zOrcidValue, "family-name": zOrcidValue }).nullish(),
  biography: z.object({ content: z.string().nullish() }).nullish(),
  "researcher-urls": z
    .object({
      "researcher-url": z
        .array(z.object({ "url-name": z.string().nullish(), url: zOrcidValue }))
        .nullish(),
    })
    .nullish(),
  addresses: z.object({ address: z.array(z.object({ country: zOrcidValue })).nullish() }).nullish(),
  keywords: z
    .object({ keyword: z.array(z.object({ content: z.string().nullish() })).nullish() })
    .nullish(),
  "external-identifiers": z
    .object({
      "external-identifier": z
        .array(
          z.object({
            "external-id-type": z.string().nullish(),
            "external-id-url": zOrcidValue,
          }),
        )
        .nullish(),
    })
    .nullish(),
});

const zOrcidDate = z.object({ year: zOrcidValue, month: zOrcidValue, day: zOrcidValue }).nullish();

const zOrcidEmploymentSummary = z.object({
  "role-title": z.string().nullish(),
  "start-date": zOrcidDate,
  "end-date": zOrcidDate,
  organization: z
    .object({
      name: z.string().nullish(),
      address: z.object({ country: z.string().nullish() }).nullish(),
      "disambiguated-organization": z
        .object({
          "disambiguated-organization-identifier": z.string().nullish(),
          "disambiguation-source": z.string().nullish(),
        })
        .nullish(),
    })
    .nullish(),
});

/** The subset of ORCID v3.0's `/{iD}/employments` answer this module reads. */
const zEmploymentsFields = z.object({
  "affiliation-group": z
    .array(
      z.object({
        summaries: z
          .array(z.object({ "employment-summary": zOrcidEmploymentSummary.nullish() }))
          .nullish(),
      }),
    )
    .nullish(),
});

// ORCID sends each section's keys even when their values are null or empty, so an answer missing
// one is not that section: an error object with status 200, say.
export const zOrcidPersonPayload = zPersonFields.required();
export const zOrcidEmploymentsPayload = zEmploymentsFields.required();

export type OrcidPersonPayload = z.infer<typeof zPersonFields>;
export type OrcidEmploymentSummary = z.infer<typeof zOrcidEmploymentSummary>;
export type OrcidEmploymentsPayload = z.infer<typeof zEmploymentsFields>;

/** The two sections of a public record, as ORCID answered them. */
export interface OrcidRecordPayloads {
  person: OrcidPersonPayload;
  employments: OrcidEmploymentsPayload;
}

/** What a public record offers a profile, fitted to openJII's own rules. */
export interface OrcidImportRead {
  record: OrcidImportRecord;
  notes: OrcidImportNote[];
}
