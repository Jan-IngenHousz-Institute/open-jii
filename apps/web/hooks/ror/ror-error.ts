import { parseApiError } from "@/util/apiError";

/** The backend's answer when ROR itself could not be reached; any other failure is a plain one. */
export function isRorUnavailable(error: unknown): boolean {
  return parseApiError(error)?.code === "ROR_UNAVAILABLE";
}
