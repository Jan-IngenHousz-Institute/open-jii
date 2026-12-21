import type { RorRecord } from "../../../common/modules/ror/services/organizations/organizations.types";
import type { Result } from "../../../common/utils/fp-utils";

export const ROR_PORT = Symbol("USERS_ROR_PORT");

export interface RorPort {
  /**
   * Read from ROR now, not from a cached copy. Any status; failure is 404 for an identifier ROR
   * does not know, 503 when unreachable.
   */
  readOrganizationAfresh(rorId: string): Promise<Result<RorRecord>>;
  /** So the next search is answered by ROR, after a pick showed the list held a stale record. */
  forgetCachedSearches(): Promise<void>;
}
