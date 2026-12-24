import { grantRoleCan, orgRoleCan, roles } from "@repo/auth/access";
import {
  and,
  eq,
  exists,
  GRANT_ROLES,
  inArray,
  or,
  organizationMembers,
  resourceGrants,
  sql,
  teamMembers,
} from "@repo/database";
import type { AnyColumn, DatabaseInstance, ResourceType, SQL, SQLWrapper } from "@repo/database";

import { roleTokenIncludes } from "./role-tokens";

/**
 * The roles that carry `contribute` on an experiment, as literal values SQL can
 * filter on. Derived from the matrix rather than restated: a listing has to answer
 * "may this caller contribute?" for a whole page at once, and `grantRoleCan` cannot
 * run per row — but it can run once, here, at module load.
 *
 * Only experiments have data to contribute to, which is why the sets are theirs.
 */
const CONTRIBUTING_GRANT_ROLES = GRANT_ROLES.filter((role) =>
  grantRoleCan(role, "experiment", "contribute"),
);

const CONTRIBUTING_ORG_ROLES = Object.keys(roles).filter((role) =>
  orgRoleCan(role, "experiment", "contribute"),
);

function readingRoles(resourceType: ResourceType): RelationshipRoleFilters {
  return {
    grant: GRANT_ROLES.filter((role) => grantRoleCan(role, resourceType, "read")),
    owningOrg: Object.keys(roles).filter((role) => orgRoleCan(role, resourceType, "read")),
  };
}

/** Which stored roles an arm accepts, per role column. Absent means any role. */
interface RelationshipRoleFilters {
  /** Accepted values of `resource_grants.role`. */
  grant: readonly string[];
  /** Accepted values of `organization_members.role` on the **owning** organization. */
  owningOrg: readonly string[];
}

interface ResourceScopeParams {
  database: DatabaseInstance;
  resourceType: ResourceType;
  resourceIdColumn: AnyColumn;
  organizationIdColumn: AnyColumn;
  userId: string | undefined;
  forSearch?: boolean;
}

/**
 * The individual relationship probes, kept separately so both the "mine" predicate and
 * the ranking tier are built from the same subqueries and can never drift apart.
 *
 * `roleFilters` narrows each arm to the roles that carry a particular action, for
 * callers asking what the caller may *do* rather than merely whether they are tied
 * to the row.
 */
function resourceRelationshipParts(
  params: ResourceScopeParams & { userId: string; roleFilters?: RelationshipRoleFilters },
) {
  const { database, resourceType, resourceIdColumn, organizationIdColumn, userId, roleFilters } =
    params;

  // The grant's own role decides every grant arm, the organization grantee's
  // included: reaching a grant through an organization you belong to says nothing
  // about what the grant hands out. Matches `can()`'s grant tiers.
  const grantRole = roleFilters
    ? roleTokenIncludes(resourceGrants.role, roleFilters.grant)
    : undefined;
  const owningOrgRole = roleFilters
    ? roleTokenIncludes(organizationMembers.role, roleFilters.owningOrg)
    : undefined;

  // Search ranks entire sets. Correlating each grant to each candidate makes Postgres
  // charge for a lookup per row and compile the whole union even when it uses a hash.
  const sameResource = params.forSearch
    ? undefined
    : eq(resourceGrants.resourceId, resourceIdColumn);
  const sameOrg = params.forSearch
    ? undefined
    : eq(organizationMembers.organizationId, organizationIdColumn);
  // A null owning organization must give the same false result as EXISTS.
  const matches = (column: AnyColumn, ids: SQLWrapper) =>
    params.forSearch ? sql`(${inArray(column, ids)}) is true` : exists(ids);

  return {
    userGrantExists: matches(
      resourceIdColumn,
      database
        .select({ id: resourceGrants.resourceId })
        .from(resourceGrants)
        .where(
          and(
            eq(resourceGrants.resourceType, resourceType),
            sameResource,
            eq(resourceGrants.granteeType, "user"),
            eq(resourceGrants.granteeId, userId),
            grantRole,
          ),
        ),
    ),
    teamGrantExists: matches(
      resourceIdColumn,
      database
        .select({ id: resourceGrants.resourceId })
        .from(resourceGrants)
        .innerJoin(teamMembers, eq(teamMembers.teamId, resourceGrants.granteeId))
        .where(
          and(
            eq(resourceGrants.resourceType, resourceType),
            sameResource,
            eq(resourceGrants.granteeType, "team"),
            eq(teamMembers.userId, userId),
            grantRole,
          ),
        ),
    ),
    orgGrantExists: matches(
      resourceIdColumn,
      database
        .select({ id: resourceGrants.resourceId })
        .from(resourceGrants)
        .innerJoin(
          organizationMembers,
          eq(organizationMembers.organizationId, resourceGrants.granteeId),
        )
        .where(
          and(
            eq(resourceGrants.resourceType, resourceType),
            sameResource,
            eq(resourceGrants.granteeType, "organization"),
            eq(organizationMembers.userId, userId),
            grantRole,
          ),
        ),
    ),
    owningOrgMemberExists: matches(
      organizationIdColumn,
      database
        .select({ id: organizationMembers.organizationId })
        .from(organizationMembers)
        .where(and(sameOrg, eq(organizationMembers.userId, userId), owningOrgRole)),
    ),
  };
}

/**
 * Every path that ties a caller to a row personally: membership of the owning
 * organization, or a grant on it (direct, team or org). Visibility is deliberately
 * not part of it, so this is the access scope minus rows reachable by anyone.
 *
 * Returned separately from {@link accessibleResourceCondition} so a "mine" listing
 * can narrow to these paths without re-deriving them, and so the two can never
 * drift apart. Undefined with no authenticated caller: none of it resolves.
 */
export function relatedResourceCondition(params: ResourceScopeParams): SQL | undefined {
  if (!params.userId) {
    return undefined;
  }

  const { userGrantExists, teamGrantExists, orgGrantExists, owningOrgMemberExists } =
    resourceRelationshipParts({ ...params, userId: params.userId });

  return or(userGrantExists, teamGrantExists, orgGrantExists, owningOrgMemberExists);
}

/**
 * The same relationship paths as {@link relatedResourceCondition}, narrowed to the
 * roles that carry `contribute` — the SQL answer to the question `can(contribute)`
 * answers one row at a time, for a whole listing at once.
 *
 * Role-aware on purpose. Bare relationship existence is **not** equivalent: both
 * role columns are unrestricted text, so a grant carrying `member`, or an owning-org
 * membership carrying `viewer`, would make a list row claim membership the access
 * read refuses. Authorship is not an arm, because authorship is not an access path:
 * a creator since removed from the owning organization can still see a public
 * experiment and still cannot measure into it.
 */
export function contributingResourceCondition(params: {
  database: DatabaseInstance;
  resourceType: ResourceType;
  resourceIdColumn: AnyColumn;
  organizationIdColumn: AnyColumn;
  userId: string | undefined;
}): SQL | undefined {
  if (!params.userId) {
    return undefined;
  }

  const { userGrantExists, teamGrantExists, orgGrantExists, owningOrgMemberExists } =
    resourceRelationshipParts({
      ...params,
      userId: params.userId,
      roleFilters: {
        grant: CONTRIBUTING_GRANT_ROLES,
        owningOrg: CONTRIBUTING_ORG_ROLES,
      },
    });

  return or(userGrantExists, teamGrantExists, orgGrantExists, owningOrgMemberExists);
}

export function readingResourceCondition(params: ResourceScopeParams): SQL | undefined {
  if (!params.userId) {
    return undefined;
  }

  const { userGrantExists, teamGrantExists, orgGrantExists, owningOrgMemberExists } =
    resourceRelationshipParts({
      ...params,
      userId: params.userId,
      roleFilters: readingRoles(params.resourceType),
    });

  return or(userGrantExists, teamGrantExists, orgGrantExists, owningOrgMemberExists);
}

/** Relationship tiers, highest wins. Ordering only: access is decided elsewhere. */
export const RESOURCE_TIER = { owned: 3, shared: 2, org: 1, public: 0 } as const;

/**
 * How closely the caller is tied to each row, as a rank key. Anonymous callers get a
 * constant 0, so ordering degrades to pure relevance/recency.
 */
export function resourceTierExpression(
  params: ResourceScopeParams & { createdByColumn: AnyColumn },
): SQL<number> {
  const { createdByColumn, userId } = params;

  // Cast, never a bare integer: Postgres reads an unadorned constant in ORDER BY as
  // an ordinal position, so a plain `0` would fail the query rather than sort by it.
  if (!userId) {
    return sql<number>`${sql.raw(String(RESOURCE_TIER.public))}::int`;
  }

  const { userGrantExists, teamGrantExists, orgGrantExists, owningOrgMemberExists } =
    resourceRelationshipParts({ ...params, userId });

  return sql<number>`(CASE
    WHEN ${eq(createdByColumn, userId)} THEN ${sql.raw(String(RESOURCE_TIER.owned))}
    WHEN ${or(userGrantExists, teamGrantExists)} THEN ${sql.raw(String(RESOURCE_TIER.shared))}
    WHEN ${or(orgGrantExists, owningOrgMemberExists)} THEN ${sql.raw(String(RESOURCE_TIER.org))}
    ELSE ${sql.raw(String(RESOURCE_TIER.public))}
  END)`;
}

/** The names {@link resourceRoleExpression} reports, strongest first. */
export type ResourceRoleName = "owner" | "admin" | "viewer" | "member";

/**
 * The strongest role that reaches the caller on each row, by name: the owning
 * organization's role and every grant (direct, team, org) are read, and only the
 * stored role decides it. Authorship is not a role, so a creator without one gets
 * null, as does anyone reaching the row only because it is public. `owner` and
 * `admin` carry the same control; the name is reported because it is what they were
 * given. The lowest tier is named by where it comes from: a `viewer` grant reports
 * `viewer`, plain owning-org membership reports `member`, and a caller holding both
 * gets `viewer`, the name the collaborators list shows them under.
 */
export function resourceRoleExpression(params: {
  database: DatabaseInstance;
  resourceType: ResourceType;
  resourceIdColumn: AnyColumn;
  organizationIdColumn: AnyColumn;
  userId: string | undefined;
}): SQL<ResourceRoleName | null> {
  const { userId } = params;
  if (!userId) {
    return sql<null>`null::text`;
  }

  // A side left out drops its arms; the filter list cannot be empty, so its slot is
  // filled from the other side and never read.
  const holds = (roles: { grant?: readonly string[]; owningOrg?: readonly string[] }) => {
    const grant = roles.grant ?? roles.owningOrg ?? [];
    const owningOrg = roles.owningOrg ?? grant;
    const parts = resourceRelationshipParts({
      ...params,
      userId,
      roleFilters: { grant, owningOrg },
    });
    return or(
      ...(roles.grant ? [parts.userGrantExists, parts.teamGrantExists, parts.orgGrantExists] : []),
      ...(roles.owningOrg ? [parts.owningOrgMemberExists] : []),
    );
  };

  return sql<ResourceRoleName | null>`(CASE
    WHEN ${holds({ grant: ["owner"], owningOrg: ["owner"] })} THEN 'owner'
    WHEN ${holds({ grant: ["admin"], owningOrg: ["admin"] })} THEN 'admin'
    WHEN ${holds({ grant: ["viewer"] })} THEN 'viewer'
    WHEN ${holds({ owningOrg: ["member"] })} THEN 'member'
    ELSE NULL
  END)`;
}

/**
 * Build the list-scoping predicate for an org-owned, shareable resource, matching
 * `can()`'s read precedence: a row is visible when it is public, the caller is a
 * member of the owning organization, or the caller holds a grant on it (direct,
 * team or org).
 *
 * Listings and global search share this check so neither can reveal the name of
 * a private resource the caller cannot reach.
 *
 * With no authenticated caller only public rows match: membership and grants cannot
 * be resolved without a user.
 */
export function accessibleResourceCondition(
  params: ResourceScopeParams & { visibilityColumn: AnyColumn },
): SQL | undefined {
  const isPublic = eq(params.visibilityColumn, "public");
  const related = relatedResourceCondition(params);

  return related ? or(isPublic, related) : isPublic;
}
