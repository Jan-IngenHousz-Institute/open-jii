import type {
  OrcidImportNote,
  OrcidImportRecord,
} from "@repo/api/domains/user/orcid-import.schema";

interface OrcidValue {
  value?: string | null;
}

/** The subset of ORCID v3.0's `/{iD}/person` answer this module reads. */
export interface OrcidPersonPayload {
  name?: {
    "given-names"?: OrcidValue | null;
    "family-name"?: OrcidValue | null;
  } | null;
  biography?: { content?: string | null } | null;
  "researcher-urls"?: {
    "researcher-url"?: { "url-name"?: string | null; url?: OrcidValue | null }[] | null;
  } | null;
  addresses?: { address?: { country?: OrcidValue | null }[] | null } | null;
  keywords?: { keyword?: { content?: string | null }[] | null } | null;
  "external-identifiers"?: {
    "external-identifier"?:
      | {
          "external-id-type"?: string | null;
          "external-id-url"?: OrcidValue | null;
        }[]
      | null;
  } | null;
}

interface OrcidDate {
  year?: OrcidValue | null;
  month?: OrcidValue | null;
  day?: OrcidValue | null;
}

export interface OrcidEmploymentSummary {
  "role-title"?: string | null;
  "start-date"?: OrcidDate | null;
  "end-date"?: OrcidDate | null;
  organization?: {
    name?: string | null;
    address?: { country?: string | null } | null;
    "disambiguated-organization"?: {
      "disambiguated-organization-identifier"?: string | null;
      "disambiguation-source"?: string | null;
    } | null;
  } | null;
}

/** The subset of ORCID v3.0's `/{iD}/employments` answer this module reads. */
export interface OrcidEmploymentsPayload {
  "affiliation-group"?:
    | {
        summaries?: { "employment-summary"?: OrcidEmploymentSummary | null }[] | null;
      }[]
    | null;
}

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
