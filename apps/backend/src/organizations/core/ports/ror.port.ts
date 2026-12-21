import type { RorSearchItem } from "@repo/api/domains/organization/organization.schema";

import type { RorRecord } from "../../../common/modules/ror/services/organizations/organizations.types";
import type { Result } from "../../../common/utils/fp-utils";

export const ROR_PORT = Symbol("ROR_PORT");

export interface RorPort {
  /**
   * Active records only, at most ten; failure is 503 when ROR cannot be reached. `fresh` asks
   * ROR rather than answering from a cached search.
   */
  searchOrganizations(
    query: string,
    options?: { fresh?: boolean },
  ): Promise<Result<RorSearchItem[]>>;
  /** Any status; failure is 404 for an identifier ROR does not know, 503 when unreachable. */
  getOrganization(rorId: string): Promise<Result<RorRecord>>;
}
