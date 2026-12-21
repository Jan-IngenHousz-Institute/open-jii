import { parseApiError } from "@/util/apiError";

/** The backend's answer when ROR itself could not be reached; any other failure is a plain one. */
export function isRorUnavailable(error: unknown): boolean {
  return parseApiError(error)?.code === "ROR_UNAVAILABLE";
}

/** The link's refusal when ROR now holds a value other than the one the dialog showed. */
export function isRorRecordChanged(error: unknown): boolean {
  return parseApiError(error)?.code === "ROR_RECORD_CHANGED";
}

/** A pick's refusal for a record ROR now marks inactive or withdrawn. */
export function isRorRecordNotActive(error: unknown): boolean {
  return parseApiError(error)?.code === "ROR_RECORD_NOT_ACTIVE";
}

/** A pick's refusal when the affiliation was saved elsewhere since the editor opened. */
export function isAffiliationChanged(error: unknown): boolean {
  return parseApiError(error)?.code === "AFFILIATION_CHANGED";
}
