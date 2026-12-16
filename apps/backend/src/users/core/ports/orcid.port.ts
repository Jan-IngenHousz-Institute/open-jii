import type { OrcidImportRead } from "../../../common/modules/orcid/services/records/records.types";
import type { Result } from "../../../common/utils/fp-utils";

export const ORCID_PORT = Symbol("USERS_ORCID_PORT");

export interface OrcidPort {
  /** What the public record offers a profile, read afresh; failure is 503 when unreachable. */
  readImport(orcidId: string): Promise<Result<OrcidImportRead>>;
}
