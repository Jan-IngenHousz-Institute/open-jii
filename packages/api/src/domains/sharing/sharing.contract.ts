import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../shared/basic-read.ts";
import {
  zCollaboratorGrantPathParams,
  zCollaboratorsPathParams,
  zCreateCollaboratorBody,
  zGranteeOrganizationList,
  zGranteeUserList,
  zResourceGrantList,
  zSearchGranteeOrganizationsQuery,
  zSearchGranteeUsersQuery,
  zUpdateCollaboratorBody,
} from "./sharing.schema.ts";

/**
 * Generic per-resource sharing (collaborators) over the polymorphic
 * `resource_grants` table — one contract for every shareable type. Authorization is
 * `can(share)` inside each use-case rather than a static guard, because
 * `resourceType` is a runtime path value.
 *
 * Every operation is scoped to its resource, so a grant id from elsewhere cannot be
 * read or edited through it, and `listGrants` is gated on `share` rather than
 * `read` so collaborator identities are not enumerable on public resources.
 *
 * Mutations return the full updated list so the UI needs no follow-up fetch.
 */
export const sharingContract = {
  listGrants: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/{resourceType}/{id}/collaborators",
        successStatus: 200,
      }),
    )
    .input(zCollaboratorsPathParams)
    .output(zResourceGrantList),
  createGrant: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/{resourceType}/{id}/collaborators",
        successStatus: 201,
      }),
    )
    .input(zCollaboratorsPathParams.merge(zCreateCollaboratorBody))
    .output(zResourceGrantList),
  updateGrant: oc
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/{resourceType}/{id}/collaborators/{grantId}",
        successStatus: 200,
      }),
    )
    .input(zCollaboratorGrantPathParams.merge(zUpdateCollaboratorBody))
    .output(zResourceGrantList),
  /**
   * Give up the caller's own direct grant ("leave"). The one sharing operation NOT
   * gated on `share`: the caller's own grant is the authority, so a "Can view"
   * grantee can remove themselves even though the collaborators list is invisible to
   * them. A uniform 404 when they hold no direct grant — including access held only
   * via an org grant or org membership (leaving an organization is a different
   * operation) — so nothing about the resource or its other grantees is disclosed.
   * Declared before `revokeGrant` so `me` is matched ahead of `{grantId}`.
   */
  leaveResource: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/{resourceType}/{id}/collaborators/me",
        successStatus: 204,
      }),
    )
    .input(zCollaboratorsPathParams)
    .output(z.void()),
  revokeGrant: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/{resourceType}/{id}/collaborators/{grantId}",
        successStatus: 204,
      }),
    )
    .input(zCollaboratorGrantPathParams)
    .output(z.void()),
  /**
   * Organization lookup for the grantee picker. Lives in the sharing domain rather
   * than a general `organizations` one because it exists solely to feed that picker
   * and is scoped accordingly — organizations the caller is a member of, personal
   * workspaces excluded.
   *
   * Its own path, not `/organizations/search`: the organizations domain owns
   * `/organizations/{id}`, and a literal segment inside somebody else's collection
   * resolves by controller registration order, which nothing here can guarantee.
   */
  searchGranteeOrganizations: basicRead(
    "Find organizations eligible to receive access by searching their names. Use the returned organization ID to identify a match.",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/grantee-organizations",
        successStatus: 200,
      }),
    )
    .input(zSearchGranteeOrganizationsQuery)
    .output(zGranteeOrganizationList),
  /**
   * The picker's user source, resource-scoped so every candidate can say what
   * access they already hold instead of being filtered out of the results.
   *
   * Deliberately not a parameter on the global user search: that route also feeds
   * the member and invitation pickers, and teaching it to answer "what is this
   * user's role in that organization" would disclose membership from somewhere
   * nothing scopes to a resource. Here `can(share)` already gates the answer.
   */
  searchGranteeUsers: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/{resourceType}/{id}/grantee-users",
        successStatus: 200,
      }),
    )
    .input(zSearchGranteeUsersQuery)
    .output(zGranteeUserList),
};
