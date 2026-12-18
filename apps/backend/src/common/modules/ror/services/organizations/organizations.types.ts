import type { RorOrganization } from "@repo/api/domains/organization/organization.schema";

/** The subset of a ROR v2 organization record this facade reads. */
export interface RorRecordPayload {
  id: string;
  status?: string;
  types?: string[];
  links?: { type?: string; value?: string }[];
  locations?: {
    geonames_id?: number;
    geonames_details?: {
      name?: string | null;
      country_name?: string | null;
      country_code?: string | null;
    } | null;
  }[];
  names?: { value?: string; types?: string[]; lang?: string | null }[];
}

export interface RorSearchPayload {
  number_of_results?: number;
  items?: RorRecordPayload[];
  /** Present, with no `items`, when ROR could not parse the query. */
  errors?: unknown[];
}

/** A record as openJII shows it, with ROR's status beside it for the callers that decide on it. */
export interface RorRecord {
  organization: RorOrganization;
  status: string;
}
