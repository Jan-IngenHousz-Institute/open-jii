import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { basicRead } from "../../shared/basic-read.ts";
import { excludedFromBasicReads } from "../../shared/disclosure.ts";
import {
  zGranteeTeamList,
  zGranteeTeamsPathParams,
  zLinkOrganizationRorBody,
  zMyOrganizationList,
  zOrganizationDeletionBlockers,
  zOrganizationDirectory,
  zOrganizationDirectoryQuery,
  zOrganizationIdPathParam,
  zOrganizationMembers,
  zOrganizationProfile,
  zOrganizationProfileDisplay,
  zOrganizationResources,
  zOrganizationTeamGrantList,
  zOrganizationTeamList,
  zRorIdPathParam,
  zRorOrganization,
  zRorSearchQuery,
  zRorSearchResults,
  zSetOrganizationProfileDisplayBody,
} from "./organization.schema.ts";

/**
 * Reads over the Better Auth organization models and the Research Organization
 * Registry. Nobody is put on a roster from here; the writes are the caller's own
 * profile-display choice on a membership and an owner's ROR link.
 *
 * Joining an organization is always an invitation the recipient holds, whether or not
 * they already have an account — nobody joins an organization they did not ask to
 * join — so every membership write goes through `authClient.organization.*`, where the
 * plugin owns that state machine and bounds an invitation's role by the inviter's own
 * (only an owner may offer ownership). The one exception is approving a join request,
 * which the join-requests contract owns: there the person asked.
 *
 * Personal workspaces are excluded from all of it except `listMyOrganizations`,
 * which needs them as the default target of the resource create pickers.
 */
export const organizationContract = {
  /**
   * The directory: non-personal organizations the caller may see — every public one,
   * plus the private ones they belong to. `membershipStatus` per row is what the join
   * CTA keys off.
   *
   * Unpaged, and every matching row comes back: this is the only listing of
   * organizations there is, so "all" has to mean all. The payload is therefore
   * unbounded in the number of organizations — an accepted trade.
   */
  listOrganizations: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/organizations",
        successStatus: 200,
        deprecated: true,
        description:
          "Use GET /api/v1/search?view=organization with the same filters. Send search text as query and read the list from data. This collection GET will be retired after mobile upgrades.",
      }),
    )
    .input(zOrganizationDirectoryQuery)
    .output(zOrganizationDirectory),
  /**
   * Organizations the caller belongs to, personal workspace included and flagged.
   * Declared on the users domain path because it is a fact about the caller.
   */
  listMyOrganizations: excludedFromBasicReads("account")
    .meta(openapi({ method: "GET", path: "/api/v1/users/me/organizations", successStatus: 200 }))
    .output(zMyOrganizationList),
  /**
   * Whether the caller's researcher profile lists one of their organizations. Only
   * the caller's own membership; 404 when there is none, 400 for a personal
   * workspace, and 400 for switching on a private organization. Switching off works
   * for a private organization too.
   */
  setOrganizationProfileDisplay: oc
    .meta(
      openapi({ method: "PATCH", path: "/api/v1/users/me/organizations/{id}", successStatus: 200 }),
    )
    .input(zOrganizationIdPathParam.merge(zSetOrganizationProfileDisplayBody))
    .output(zOrganizationProfileDisplay),
  /**
   * A private organization answers 404 rather than 403 for non-members: a 403
   * would confirm that an organization with that id exists.
   */
  getOrganization: basicRead(
    "Look up an organization by ID to see its profile, size and your membership status.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/organizations/{id}", successStatus: 200 }))
    .input(zOrganizationIdPathParam)
    .output(zOrganizationProfile),
  /**
   * Resources showcase. Each type's access-scoped `findAll` does the filtering, so
   * an outsider sees the public rows and a member sees everything they may read.
   * `totals` counts the same access-scoped set the capped rows come from.
   */
  listOrganizationResources: basicRead(
    "Browse the resources visible to you in one organization and see their totals.",
  )
    .meta(
      openapi({ method: "GET", path: "/api/v1/organizations/{id}/resources", successStatus: 200 }),
    )
    .input(zOrganizationIdPathParam)
    .output(zOrganizationResources),
  /** The roster. Members only: who belongs to an organization is not public. */
  listOrganizationMembers: oc
    .meta(
      openapi({ method: "GET", path: "/api/v1/organizations/{id}/members", successStatus: 200 }),
    )
    .input(zOrganizationIdPathParam)
    .output(zOrganizationMembers),
  /**
   * What blocks this organization's deletion, across every owned resource type.
   * Owner-only, because deleting is: it answers the same question the delete guard
   * asks, so the danger zone can refuse up front instead of after a confirmation.
   */
  getOrganizationDeletionBlockers: excludedFromBasicReads("administration")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/organizations/{id}/deletion-blockers",
        successStatus: 200,
      }),
    )
    .input(zOrganizationIdPathParam)
    .output(zOrganizationDeletionBlockers),
  /**
   * Active ROR records only, at most ten, for any signed-in person. Throttled per person.
   * Answers are cached, so a record can lag ROR by up to a day. 503 when ROR cannot be
   * reached.
   */
  searchRorOrganizations: excludedFromBasicReads("external-request")
    .meta(openapi({ method: "GET", path: "/api/v1/ror/organizations", successStatus: 200 }))
    .input(zRorSearchQuery)
    .output(zRorSearchResults),
  /**
   * One ROR record by its identifier, whatever its status, for any signed-in person; 404
   * when ROR does not know it. Cached like the search, and 503 when ROR cannot be reached.
   */
  getRorOrganization: excludedFromBasicReads("external-request")
    .meta(openapi({ method: "GET", path: "/api/v1/ror/organizations/{rorId}", successStatus: 200 }))
    .input(zRorIdPathParam)
    .output(zRorOrganization),
  /**
   * Links the organization to a ROR record and copies the named fields from it, in one
   * write. Owner only. The record is read from ROR first, so only an identifier ROR lists
   * as active is stored: 404 for one it does not know, 400 for one that is not active, and
   * 409 `ROR_RECORD_CHANGED`, with nothing written, when a field named in `fill` differs
   * from `shown`.
   */
  linkOrganizationRor: oc
    .meta(openapi({ method: "PUT", path: "/api/v1/organizations/{id}/ror", successStatus: 200 }))
    .input(zOrganizationIdPathParam.merge(zLinkOrganizationRorBody))
    .output(zOrganizationProfile),
  /** Removes the link and leaves every other field as it is. Owner only. */
  unlinkOrganizationRor: oc
    .meta(openapi({ method: "DELETE", path: "/api/v1/organizations/{id}/ror", successStatus: 200 }))
    .input(zOrganizationIdPathParam)
    .output(zOrganizationProfile),
  /** Teams with their members, for the teams surface. Members only. */
  listOrganizationTeams: oc
    .meta(openapi({ method: "GET", path: "/api/v1/organizations/{id}/teams", successStatus: 200 }))
    .input(zOrganizationIdPathParam)
    .output(zOrganizationTeamList),
  /**
   * What the organization's teams can reach: every grant naming one of them, across
   * all its teams in one read. Members only, the same gate as the teams themselves.
   *
   * One read for the whole organization rather than one per team, because both
   * callers want it that way — the teams grid needs a count on every card at once,
   * and a team's own page is a filter over the same answer.
   */
  listOrganizationTeamGrants: excludedFromBasicReads("administration")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/organizations/{id}/team-grants",
        successStatus: 200,
      }),
    )
    .input(zOrganizationIdPathParam)
    .output(zOrganizationTeamGrantList),
  /**
   * The grantee picker's team source: teams of the resource's **owning** org, so a
   * team can never be granted access outside the organization it belongs to. Gated
   * on `can(share)` like the rest of the sharing surface rather than on membership.
   */
  listGranteeTeams: basicRead(
    "Find teams eligible to receive access to a resource. Supply its resourceType and ID.",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/{resourceType}/{id}/grantee-teams",
        successStatus: 200,
      }),
    )
    .input(zGranteeTeamsPathParams)
    .output(zGranteeTeamList),
};
