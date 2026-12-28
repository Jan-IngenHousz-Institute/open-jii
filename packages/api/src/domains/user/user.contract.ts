import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { excludedFromBasicReads, nonDelegable } from "../../shared/disclosure.ts";
import {
  zImportFromOrcidBody,
  zImportFromOrcidResponse,
  zOrcidImportPreview,
} from "./orcid-import.schema.ts";
import {
  zCreateInvitationBody,
  zCreateUserProfileBody,
  zCreateUserProfileResponse,
  zDeletionBlockersResponse,
  zInvitation,
  zInvitationIdPathParam,
  zInvitationList,
  zListInvitationsQuery,
  zMarkWhatsNewSeenBody,
  zSearchUsersQuery,
  zSetAffiliationFromRorBody,
  zSetAffiliationFromRorResponse,
  zUser,
  zUserIdPathParam,
  zUserProfileResponse,
  zUserSearchResultList,
  zWhatsNewSeenResponse,
} from "./user.schema.ts";

export const userContract = {
  searchUsers: oc
    .meta(openapi({ method: "GET", path: "/api/v1/users/search", successStatus: 200 }))
    .input(zSearchUsersQuery)
    .output(zUserSearchResultList),
  getUser: oc
    .meta(openapi({ method: "GET", path: "/api/v1/users/{id}", successStatus: 200 }))
    .input(zUserIdPathParam)
    .output(zUser),
  createUserProfile: oc
    .meta(openapi({ method: "POST", path: "/api/v1/users/profile", successStatus: 201 }))
    .input(zCreateUserProfileBody)
    .output(zCreateUserProfileResponse),
  getUserProfile: excludedFromBasicReads("account")
    .meta(openapi({ method: "GET", path: "/api/v1/users/{id}/profile", successStatus: 200 }))
    .input(zUserIdPathParam)
    .output(zUserProfileResponse),
  /**
   * What the caller's own public ORCID record offers for their profile, read afresh. 404 when
   * no ORCID account is connected, 403 for a deactivated profile, 503 when ORCID cannot be
   * reached.
   */
  getOrcidImport: oc
    .meta(openapi({ method: "GET", path: "/api/v1/users/me/orcid-import", successStatus: 200 }))
    .output(zOrcidImportPreview),
  /**
   * Copies the named fields from the caller's ORCID record, read again here. The values come
   * from that read, never from the body; `shown` only refuses with 409 a write of values the
   * caller did not see.
   */
  importFromOrcid: oc
    .meta(openapi({ method: "POST", path: "/api/v1/users/me/orcid-import", successStatus: 200 }))
    .input(zImportFromOrcidBody)
    .output(zImportFromOrcidResponse),
  /**
   * Sets the caller's affiliation to ROR's name for the record and its identifier, both from
   * the backend's own read; `shownName` only refuses with 409 a name the caller did not see.
   * 400 for a record that is not active or a name too long to store, 403 for a deactivated
   * profile, 404 for a record ROR does not know or no profile, 503 when ROR cannot be reached.
   */
  setAffiliationFromRor: oc
    .meta(openapi({ method: "PUT", path: "/api/v1/users/me/affiliation", successStatus: 200 }))
    .input(zSetAffiliationFromRorBody)
    .output(zSetAffiliationFromRorResponse),
  deleteUser: nonDelegable
    .meta(openapi({ method: "DELETE", path: "/api/v1/users/{id}", successStatus: 204 }))
    .input(zUserIdPathParam)
    .output(z.void()),
  getDeletionBlockers: excludedFromBasicReads("administration")
    .meta(
      openapi({ method: "GET", path: "/api/v1/users/{id}/deletion-blockers", successStatus: 200 }),
    )
    .input(zUserIdPathParam)
    .output(zDeletionBlockersResponse),
  createInvitation: oc
    .meta(openapi({ method: "POST", path: "/api/v1/invitations", successStatus: 201 }))
    .input(zCreateInvitationBody)
    .output(zInvitation),
  listInvitations: oc
    .meta(openapi({ method: "GET", path: "/api/v1/invitations", successStatus: 200 }))
    .input(zListInvitationsQuery)
    .output(zInvitationList),
  revokeInvitation: oc
    .meta(
      openapi({ method: "DELETE", path: "/api/v1/invitations/{invitationId}", successStatus: 204 }),
    )
    .input(zInvitationIdPathParam)
    .output(z.void()),
  getWhatsNewSeen: excludedFromBasicReads("account")
    .meta(openapi({ method: "GET", path: "/api/v1/whats-new/seen", successStatus: 200 }))
    .output(zWhatsNewSeenResponse),
  markWhatsNewSeen: oc
    .meta(openapi({ method: "POST", path: "/api/v1/whats-new/seen", successStatus: 200 }))
    .input(zMarkWhatsNewSeenBody)
    .output(zWhatsNewSeenResponse),
};
