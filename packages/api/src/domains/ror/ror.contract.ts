import { oc } from "@orpc/contract";

import {
  zRorIdPathParam,
  zRorOrganization,
  zRorSearchQuery,
  zRorSearchResults,
} from "./ror.schema.ts";

/**
 * Reads over the Research Organization Registry, for any signed-in person. Answers are
 * cached, so a record can lag ROR by up to a day. 503 when ROR cannot be reached.
 */
export const rorContract = {
  /** Active records only, at most ten. Throttled per person. */
  searchRorOrganizations: oc
    .route({ method: "GET", path: "/api/v1/ror/organizations", successStatus: 200 })
    .input(zRorSearchQuery)
    .output(zRorSearchResults),
  /** One record by its identifier, whatever its status; 404 when ROR does not know it. */
  getRorOrganization: oc
    .route({ method: "GET", path: "/api/v1/ror/organizations/{rorId}", successStatus: 200 })
    .input(zRorIdPathParam)
    .output(zRorOrganization),
};
