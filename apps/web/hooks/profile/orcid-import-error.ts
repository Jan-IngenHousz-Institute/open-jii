import { parseApiError } from "@/util/apiError";

/** The backend's answer when ORCID itself could not be reached. */
export function isOrcidUnavailable(error: unknown): boolean {
  return parseApiError(error)?.code === "ORCID_UNAVAILABLE";
}

/** The import's refusal when the record now holds a value other than the one the dialog showed. */
export function isOrcidRecordChanged(error: unknown): boolean {
  return parseApiError(error)?.code === "ORCID_RECORD_CHANGED";
}

/** The profile save's own refusal, for a list changed elsewhere since the dialog opened. */
export function isProfileListChanged(error: unknown): boolean {
  return parseApiError(error)?.code === "CONFLICT";
}
