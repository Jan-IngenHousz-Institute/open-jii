import { Inject, Injectable } from "@nestjs/common";

import { ORGANIZATION_TYPE_SEARCH_ALIASES } from "@repo/api/domains/organization/organization.schema";
import type {
  OrganizationSort,
  OrganizationType,
} from "@repo/api/domains/organization/organization.schema";
import type { ResourceScope } from "@repo/api/shared/listing";
import {
  and,
  asc,
  calibrationDefinitions,
  desc,
  eq,
  exists,
  deviceGroups,
  experiments,
  getTableName,
  ilike,
  inArray,
  iotDevices,
  isNotPersonalOrgSql,
  isPersonalOrgSlug,
  macros,
  organizationJoinRequests,
  organizationMembers,
  organizations,
  or,
  profiles,
  protocols,
  resourceGrants,
  sql,
  teamMembers,
  teams,
  users,
  workbooks,
} from "@repo/database";
import type { AnyColumn, DatabaseInstance, ResourceType, SQL } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import { escapeLike, tsQuery } from "../../../common/utils/fts";
import {
  getAnonymizedAvatarUrl,
  getAnonymizedEmail,
  getAnonymizedFirstName,
  getAnonymizedLastName,
  getAnonymizedShowOnProfile,
} from "../../../common/utils/profile-anonymization";
import {
  RESOURCE_TIER,
  accessibleResourceCondition,
} from "../../../common/utils/resource-access-scope";
import { listingOrder, profileMatch, rankedSearch } from "../../../common/utils/search-listing";
import type {
  GranteeTeamDto,
  MembershipStatus,
  MyOrganizationDto,
  OrganizationAccessRow,
  OrganizationDirectoryEntryDto,
  OrganizationMemberDto,
  OrganizationResourceTotalsDto,
  OrganizationTeamDto,
  OrganizationTeamGrantDto,
} from "../models/organization.model";
import { normalizeOrgRole } from "../organization-access";

/**
 * The resource tables an organization can own, keyed by the grant enum so a new
 * org-owning type cannot be added without this stopping compiling — the same total
 * `Record` the delete guard in `@repo/auth` keys its own count on. The two have to
 * agree: this one decides whether the danger zone offers deletion, that one decides
 * whether the delete succeeds, and a type missing here would offer a delete the
 * server then refuses.
 *
 * The constraint names the columns {@link accessibleResourceCondition} needs, so every
 * owned type is scopeable by the shared read predicate.
 */
const OWNED_RESOURCE_TABLES = {
  experiment: experiments,
  macro: macros,
  protocol: protocols,
  workbook: workbooks,
  device: iotDevices,
  device_group: deviceGroups,
  calibration_definition: calibrationDefinitions,
} as const satisfies Record<
  ResourceType,
  { id: AnyColumn; organizationId: AnyColumn; visibility: AnyColumn }
>;

/**
 * What each owned type is called — the one column a table of grants cannot supply on
 * its own.
 *
 * A device is the only type whose `name` is nullable, so it falls back to its thing
 * name, which is not. The fallback is deliberately another identifier and not a
 * placeholder: {@link OrganizationRepository.listTeamGrants} inner-joins the resource,
 * so a device reaching this expression exists and merely has not been named.
 */
const RESOURCE_NAME_SQL: Record<ResourceType, SQL> = {
  experiment: sql`${experiments.name}`,
  macro: sql`${macros.name}`,
  protocol: sql`${protocols.name}`,
  workbook: sql`${workbooks.name}`,
  device: sql`COALESCE(${iotDevices.name}, ${iotDevices.thingName})`,
  device_group: sql`${deviceGroups.name}`,
  calibration_definition: sql`${calibrationDefinitions.name}`,
};

/**
 * Every type the showcase lists and counts, which is every type an organization can
 * own. Read off {@link OWNED_RESOURCE_TABLES} rather than listed again: a separate list
 * is one nobody is forced to extend, so a newly grantable type would land, be counted
 * nowhere, and leave the page quietly claiming a smaller estate than the organization
 * has. The keys are exhaustive because that map's `satisfies` says so.
 */
const OWNED_RESOURCE_TYPES = Object.keys(OWNED_RESOURCE_TABLES) as ResourceType[];

/**
 * Every resource a grant can name, with the name to show for it —
 * {@link ALL_STAFFED_RESOURCES} plus that column. Generated from the same total map,
 * so a new grantable type joins this set by being added there.
 */
const ALL_NAMED_RESOURCES: SQL = sql.join(
  Object.entries(OWNED_RESOURCE_TABLES).map(
    ([resourceType, table]) =>
      sql`SELECT ${resourceType}::"resource_type" AS "resource_type",
                 ${table.id} AS "id",
                 ${RESOURCE_NAME_SQL[resourceType as ResourceType]} AS "name"
          FROM ${table}`,
  ),
  sql` UNION ALL `,
);

/**
 * A column reference that survives being embedded in a raw `sql` fragment. Drizzle
 * only table-qualifies columns when the surrounding query has joins, so an
 * unqualified `"id"` inside a correlated subquery silently binds to the subquery's
 * own table instead of the outer one — and the count comes back zero.
 */
function qualified(table: string, column: string): SQL {
  return sql`${sql.identifier(table)}.${sql.identifier(column)}`;
}

/** Live member count of an organization, as a correlated subquery (no N+1). */
function memberCountSql(): SQL<number> {
  return sql<number>`(
    SELECT COUNT(*)::int FROM ${organizationMembers}
    WHERE ${qualified("organization_members", "organization_id")} = ${qualified("organizations", "id")}
  )`.mapWith(Number);
}

/**
 * The one definition of "resources of this type, in this organization, that this caller
 * may read". Every count builds from here, so the directory pill, the profile and the
 * per-type totals cannot disagree.
 *
 * Cheaper per listing row than it looks: the grant arms depend only on `userId`, so
 * Postgres hash-builds them once per statement rather than per row. Do not hand-roll a
 * member/non-member `CASE` to help — that is what the planner already does.
 */
function accessibleResourceCountSql(params: {
  database: DatabaseInstance;
  resourceType: ResourceType;
  organizationIdSql: SQL;
  userId: string | undefined;
}): SQL<number> {
  const table = OWNED_RESOURCE_TABLES[params.resourceType];
  const scope = accessibleResourceCondition({
    database: params.database,
    resourceType: params.resourceType,
    resourceIdColumn: table.id,
    organizationIdColumn: table.organizationId,
    visibilityColumn: table.visibility,
    userId: params.userId,
  });

  return sql<number>`(
    SELECT COUNT(*)::int FROM ${table}
    WHERE ${qualified(getTableName(table), "organization_id")} = ${params.organizationIdSql}
      AND ${scope}
  )`.mapWith(Number);
}

/**
 * How much of the organization the caller can actually reach, summed across every type
 * it can own — one correlated count per table rather than a join, so a listing pays for
 * the sum once per row instead of fanning its rows out once per owned type.
 *
 * Scoped, not absolute: the unscoped total promised a visitor 43 resources and then
 * showed them 3. So the same organization reports a different size to different
 * readers, which is accepted — the alternative is wrong for every non-member.
 */
function resourceCountSql(database: DatabaseInstance, userId: string | undefined): SQL<number> {
  return sql<number>`(${sql.join(
    OWNED_RESOURCE_TYPES.map((resourceType) =>
      accessibleResourceCountSql({
        database,
        resourceType: resourceType,
        organizationIdSql: qualified("organizations", "id"),
        userId,
      }),
    ),
    sql` + `,
  )})`.mapWith(Number);
}

/**
 * Search aliases for every organization type label shown by the supported locales.
 * The compact spellings cover punctuated input after {@link tsQuery} sanitizes it
 * (`non-profit` becomes `nonprofit:*`). A tsvector match keeps partial words useful
 * while preventing arbitrary mid-word fragments such as `ate` → `private`.
 */
const ORGANIZATION_TYPE_SEARCH_TEXT: SQL<string> = sql<string>`(CASE ${organizations.type}
  ${sql.join(
    Object.entries(ORGANIZATION_TYPE_SEARCH_ALIASES).map(
      ([type, aliases]) => sql`WHEN ${type} THEN ${aliases}`,
    ),
    sql` `,
  )}
  ELSE ''
END)`;

/** Profile columns every people-shaped read in this domain selects. */
const personFields = {
  userId: users.id,
  firstName: getAnonymizedFirstName(),
  lastName: getAnonymizedLastName(),
  email: getAnonymizedEmail(),
  avatarUrl: getAnonymizedAvatarUrl(),
};

type DirectoryColumn = (typeof organizations)[keyof typeof organizations.$inferSelect];

interface DirectoryFilter {
  search?: string;
  scope?: ResourceScope;
  sort?: OrganizationSort;
  types?: OrganizationType[];
}

@Injectable()
export class OrganizationRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  /**
   * Everything the read use-cases need to decide visibility in one round trip: the
   * organization's slug (personal workspaces are excluded from the whole surface),
   * its directory visibility, and the caller's own membership role.
   */
  async findAccess(
    organizationId: string,
    userId: string,
  ): Promise<Result<OrganizationAccessRow | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          id: organizations.id,
          slug: organizations.slug,
          visibility: organizations.visibility,
          memberRole: organizationMembers.role,
        })
        .from(organizations)
        .leftJoin(
          organizationMembers,
          and(
            eq(organizationMembers.organizationId, organizations.id),
            eq(organizationMembers.userId, userId),
          ),
        )
        .where(eq(organizations.id, organizationId))
        .limit(1);

      return rows.length > 0 ? rows[0] : null;
    });
  }

  /**
   * How many resources of each type the organization owns. Counted across every owned
   * type regardless of who is asking — this answers "may this be deleted", which
   * is a fact about the organization, not about the caller's read access. Types
   * holding nothing are left out, so an empty array means deletable.
   */
  async countOwnedResources(
    organizationId: string,
  ): Promise<Result<{ resourceType: ResourceType; count: number }[]>> {
    return tryCatch(async () => {
      const rows = await this.database.execute<{ resource_type: string; count: number }>(
        sql.join(
          Object.entries(OWNED_RESOURCE_TABLES).map(
            ([resourceType, table]) =>
              sql`SELECT ${resourceType}::text AS "resource_type", count(*)::int AS "count"
                  FROM ${table}
                  WHERE ${table.organizationId} = ${organizationId}::uuid`,
          ),
          sql` UNION ALL `,
        ),
      );

      return rows
        .map((row) => ({ resourceType: row.resource_type as ResourceType, count: row.count }))
        .filter(({ count }) => count > 0);
    });
  }

  /** Whether the caller has a pending join request for this organization. */
  async hasPendingJoinRequest(organizationId: string, userId: string): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ id: organizationJoinRequests.id })
        .from(organizationJoinRequests)
        .where(
          and(
            eq(organizationJoinRequests.organizationId, organizationId),
            eq(organizationJoinRequests.userId, userId),
            eq(organizationJoinRequests.status, "pending"),
          ),
        )
        .limit(1);

      return rows.length > 0;
    });
  }

  /** The name alone, for notification copy; `findProfileFields` also counts members and resources. */
  async findName(organizationId: string): Promise<Result<string | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      return rows[0]?.name ?? null;
    });
  }

  async findProfileFields(
    organizationId: string,
    viewerUserId: string | undefined,
  ): Promise<
    Result<{
      id: string;
      name: string;
      slug: string | null;
      logo: string | null;
      type: OrganizationDirectoryEntryDto["type"];
      description: string | null;
      website: string | null;
      location: string | null;
      rorId: string | null;
      visibility: "private" | "public";
      memberCount: number;
      resourceCount: number;
      createdAt: Date;
    } | null>
  > {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          id: organizations.id,
          name: organizations.name,
          slug: organizations.slug,
          logo: organizations.logo,
          type: organizations.type,
          description: organizations.description,
          website: organizations.website,
          location: organizations.location,
          rorId: organizations.rorId,
          visibility: organizations.visibility,
          memberCount: memberCountSql(),
          // The directory's own sum, so the profile and the listing pill report the
          // same number for the same caller.
          resourceCount: resourceCountSql(this.database, viewerUserId),
          createdAt: organizations.createdAt,
        })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      return rows.length > 0 ? rows[0] : null;
    });
  }

  /**
   * Sets the ROR link and the fields filled from the record in one statement, so a link
   * never lands without its fill. `null` unlinks; fields left out are not touched.
   */
  async updateRorLink(
    organizationId: string,
    values: {
      rorId: string | null;
      type?: OrganizationType;
      location?: string;
      website?: string;
    },
  ): Promise<Result<void>> {
    return tryCatch(async () => {
      await this.database
        .update(organizations)
        .set(values)
        .where(eq(organizations.id, organizationId));
    });
  }

  async listDirectory(
    userId: string,
    params: DirectoryFilter,
  ): Promise<Result<{ organizations: OrganizationDirectoryEntryDto[] }>> {
    return tryCatch(async () => {
      const isMember = this.membershipExists(userId);
      const hasPendingRequest = exists(
        this.database
          .select()
          .from(organizationJoinRequests)
          .where(
            and(
              eq(organizationJoinRequests.organizationId, organizations.id),
              eq(organizationJoinRequests.userId, userId),
              eq(organizationJoinRequests.status, "pending"),
            ),
          ),
      );

      const rows = await this.directoryListing(userId, params, {
        slug: organizations.slug,
        logo: organizations.logo,
        location: organizations.location,
        rorId: organizations.rorId,
        memberCount: memberCountSql(),
        resourceCount: resourceCountSql(this.database, userId),
        visibility: organizations.visibility,
        membershipStatus: sql<MembershipStatus>`CASE
          WHEN ${isMember} THEN 'member'
          WHEN ${hasPendingRequest} THEN 'pending_request'
          ELSE 'none'
        END`,
      });
      return { organizations: rows.map(({ score: _score, ...entry }) => entry) };
    });
  }

  // The palette skips the directory's correlated counts and membership details.
  directoryListing<T extends Record<string, SQL | DirectoryColumn>>(
    userId: string,
    params: DirectoryFilter,
    extra: T,
  ) {
    const tier = this.organizationTierExpression(userId);
    const search = rankedSearch(organizations, params.search, tier, (term) => [
      sql`to_tsvector('english', ${ORGANIZATION_TYPE_SEARCH_TEXT}) @@ ${tsQuery(term.replace(/_/g, " "))}`,
      this.memberNameMatch(userId, term),
      this.teamNameMatch(userId, term),
    ]);
    const { database } = this;
    const orderBy = listingOrder(
      organizations.id,
      search,
      params.sort,
      {
        name: organizations.name,
        type: sql`${organizations.type}::text`,
        get members() {
          return memberCountSql();
        },
        get resources() {
          return resourceCountSql(database, userId);
        },
      },
      ...(params.sort?.length ? [] : [desc(tier), asc(organizations.name)]),
    );
    return this.database
      .select({
        id: organizations.id,
        name: organizations.name,
        description: organizations.description,
        type: organizations.type,
        score: search.score,
        ...extra,
      })
      .from(organizations)
      .where(
        and(
          this.visibleOrganizationsCondition(userId),
          search.match,
          params.scope === "related" ? this.membershipExists(userId) : undefined,
          params.types?.length ? inArray(organizations.type, params.types) : undefined,
        ),
      )
      .orderBy(...orderBy);
  }

  /** Whether the caller belongs to the `organizations` row the outer query is on. */
  private membershipExists(userId: string) {
    return exists(
      this.database
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, organizations.id),
            eq(organizationMembers.userId, userId),
          ),
        ),
    );
  }

  /**
   * The visibility boundary: public plus the caller's own, personal workspaces never.
   * Shared by the listing and global search — a drift would either hide an organization
   * from its own member or reveal a private one to an outsider.
   */
  private visibleOrganizationsCondition(userId: string): SQL | undefined {
    return and(
      or(eq(organizations.visibility, "public"), this.membershipExists(userId)),
      isNotPersonalOrgSql(),
    );
  }

  /**
   * Whether anyone here is named `term`, gated to the caller's own organizations. The
   * roster is members-only even on a public org, so an ungated probe would leak the very
   * list that guard refuses. Deactivated/deleted profiles are anonymized on the way out,
   * so matching them would surface a name the response never prints.
   */
  private memberNameMatch(userId: string, term: string): SQL {
    return sql`(${this.membershipExists(userId)} AND ${exists(
      this.database
        .select()
        .from(organizationMembers)
        .innerJoin(profiles, eq(profiles.userId, organizationMembers.userId))
        .where(and(eq(organizationMembers.organizationId, organizations.id), profileMatch(term))),
    )})`;
  }

  /**
   * Same gate as {@link memberNameMatch}: a team is a slice of the roster, so it cannot
   * be less private than one.
   */
  private teamNameMatch(userId: string, term: string): SQL {
    return sql`(${this.membershipExists(userId)} AND ${exists(
      this.database
        .select()
        .from(teams)
        .where(
          and(
            eq(teams.organizationId, organizations.id),
            ilike(teams.name, `%${escapeLike(term)}%`),
          ),
        ),
    )})`;
  }

  /**
   * The caller's tie to each row, on the shared tier scale. No `created_by` exists here,
   * so the owner role stands in for authorship.
   */
  private organizationTierExpression(userId: string): SQL<number> {
    const isOwner = exists(
      this.database
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, organizations.id),
            eq(organizationMembers.userId, userId),
            orgRoleIncludes(organizationMembers.role, ["owner"]),
          ),
        ),
    );

    return sql<number>`(CASE
      WHEN ${isOwner} THEN ${sql.raw(String(RESOURCE_TIER.owned))}
      WHEN ${this.membershipExists(userId)} THEN ${sql.raw(String(RESOURCE_TIER.org))}
      ELSE ${sql.raw(String(RESOURCE_TIER.public))}
    END)`;
  }

  /**
   * Every organization the caller belongs to, personal workspace included and
   * flagged — the create-form pickers default to it, so hiding it here would leave
   * them with nothing to select.
   */
  async listMyOrganizations(userId: string): Promise<Result<MyOrganizationDto[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          id: organizations.id,
          name: organizations.name,
          slug: organizations.slug,
          description: organizations.description,
          visibility: organizations.visibility,
          role: organizationMembers.role,
          // A plain count in practice — the caller belongs to every row here. Still
          // routed through the scoped fragment: one definition, no exceptions.
          resourceCount: resourceCountSql(this.database, userId),
          memberCount: memberCountSql(),
          showOnProfile: getAnonymizedShowOnProfile(),
        })
        .from(organizationMembers)
        .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
        .leftJoin(profiles, eq(profiles.userId, organizationMembers.userId))
        .where(eq(organizationMembers.userId, userId))
        .orderBy(asc(organizations.name));

      return rows.map((row) => ({
        ...row,
        role: normalizeOrgRole(row.role),
        isPersonal: isPersonalOrgSlug(row.slug),
      }));
    });
  }

  /**
   * Sets the flag on the caller's own membership only. Answers `null` when there is no
   * such membership, so nothing was written.
   */
  async setShowOnProfile(
    organizationId: string,
    userId: string,
    showOnProfile: boolean,
  ): Promise<Result<{ showOnProfile: boolean } | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .update(organizationMembers)
        .set({ showOnProfile })
        .where(
          and(
            eq(organizationMembers.organizationId, organizationId),
            eq(organizationMembers.userId, userId),
          ),
        )
        .returning({ showOnProfile: organizationMembers.showOnProfile });

      return rows.length > 0 ? rows[0] : null;
    });
  }

  async listMembers(organizationId: string): Promise<Result<OrganizationMemberDto[]>> {
    return tryCatch(() =>
      this.database
        .select({
          ...personFields,
          role: organizationMembers.role,
          joinedAt: organizationMembers.createdAt,
        })
        .from(organizationMembers)
        .innerJoin(users, eq(users.id, organizationMembers.userId))
        // Left, not inner: a member who accepted an invitation before completing
        // onboarding has no profile row yet and must still appear on the roster.
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(eq(organizationMembers.organizationId, organizationId))
        .orderBy(asc(organizationMembers.createdAt)),
    );
  }

  /**
   * How many resources of each owned type the caller may read in this organization.
   * The per-type breakdown of {@link resourceCountSql}, from the same fragment, so the
   * profile's single number and these agree by construction. One statement.
   *
   * Devices and device groups are permanently private, so a non-member always counts
   * zero of both.
   */
  async countAccessibleResources(
    organizationId: string,
    userId: string,
  ): Promise<Result<OrganizationResourceTotalsDto>> {
    return tryCatch(async () => {
      const counts = OWNED_RESOURCE_TYPES.map(
        (resourceType) =>
          sql`${accessibleResourceCountSql({
            database: this.database,
            resourceType: resourceType,
            organizationIdSql: sql`${organizationId}::uuid`,
            userId,
          })} AS ${sql.identifier(resourceType)}`,
      );

      // Partial, not total: the row is whatever the driver hands back, and the
      // defaults below are what make an organization owning nothing report zeros
      // rather than a hole in the totals object.
      const rows = await this.database.execute<Partial<OrganizationResourceTotalsDto>>(
        sql`SELECT ${sql.join(counts, sql`, `)}`,
      );

      const row: Partial<OrganizationResourceTotalsDto> = rows.length > 0 ? rows[0] : {};
      return {
        experiment: row.experiment ?? 0,
        protocol: row.protocol ?? 0,
        macro: row.macro ?? 0,
        workbook: row.workbook ?? 0,
        device: row.device ?? 0,
        device_group: row.device_group ?? 0,
        calibration_definition: row.calibration_definition ?? 0,
      };
    });
  }

  /**
   * Every grant naming one of this organization's teams, across all of them.
   *
   * The reverse of {@link listTeamsForGranteePicker}: that answers "which teams may
   * be granted this resource", this answers "which resources does a team already
   * reach". Swept across every staffed type, devices included — a footer counting
   * what deleting a team withdraws has to count all of it.
   *
   * The resource join is inner: a grant whose resource is gone reaches nothing, and
   * counting it would overstate the team's reach — which is also why every row that
   * does come back has a name to show, per {@link RESOURCE_NAME_SQL}.
   */
  async listTeamGrants(organizationId: string): Promise<Result<OrganizationTeamGrantDto[]>> {
    return tryCatch(async () => {
      const rows = await this.database.execute<OrganizationTeamGrantDto>(sql`
        SELECT
          ${resourceGrants.id} AS "id",
          ${teams.id} AS "teamId",
          ${resourceGrants.resourceType} AS "resourceType",
          ${resourceGrants.resourceId} AS "resourceId",
          named."name" AS "resourceName",
          ${resourceGrants.role} AS "role"
        FROM ${resourceGrants}
        JOIN ${teams} ON ${teams.id} = ${resourceGrants.granteeId}
        JOIN (${ALL_NAMED_RESOURCES}) AS named
          ON named."resource_type" = ${resourceGrants.resourceType}
         AND named."id" = ${resourceGrants.resourceId}
        WHERE ${resourceGrants.granteeType} = 'team'
          AND ${teams.organizationId} = ${organizationId}::uuid
        ORDER BY named."name"
      `);

      return [...rows];
    });
  }

  /** Teams of an organization with their members, for the teams surface. */
  async listTeams(organizationId: string): Promise<Result<OrganizationTeamDto[]>> {
    return tryCatch(async () => {
      const [teamRows, memberRows] = await Promise.all([
        this.database
          .select({
            id: teams.id,
            name: teams.name,
            organizationId: teams.organizationId,
            createdAt: teams.createdAt,
          })
          .from(teams)
          .where(eq(teams.organizationId, organizationId))
          .orderBy(asc(teams.name)),
        this.database
          .select({ teamId: teamMembers.teamId, ...personFields })
          .from(teamMembers)
          .innerJoin(teams, eq(teams.id, teamMembers.teamId))
          .innerJoin(users, eq(users.id, teamMembers.userId))
          .leftJoin(profiles, eq(profiles.userId, users.id))
          .where(eq(teams.organizationId, organizationId))
          .orderBy(asc(teamMembers.createdAt)),
      ]);

      return teamRows.map((team) => ({
        ...team,
        members: memberRows
          .filter((member) => member.teamId === team.id)
          .map(({ teamId: _teamId, ...member }) => member),
      }));
    });
  }

  /** The grantee picker's team source: teams of one organization, with sizes only. */
  async listTeamsForGranteePicker(organizationId: string): Promise<Result<GranteeTeamDto[]>> {
    return tryCatch(() =>
      this.database
        .select({
          id: teams.id,
          name: teams.name,
          organizationId: teams.organizationId,
          memberCount: sql<number>`(
            SELECT COUNT(*)::int FROM ${teamMembers}
            WHERE ${qualified("team_members", "team_id")} = ${qualified("teams", "id")}
          )`.mapWith(Number),
        })
        .from(teams)
        .where(eq(teams.organizationId, organizationId))
        .orderBy(asc(teams.name)),
    );
  }

  /**
   * The people who decide join requests: the organization's owners and admins.
   * Deactivated and closed accounts are excluded — there is nobody behind them.
   */
  async listDeciderIds(organizationId: string): Promise<Result<string[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ id: users.id })
        .from(organizationMembers)
        .innerJoin(users, eq(users.id, organizationMembers.userId))
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(
          and(
            eq(organizationMembers.organizationId, organizationId),
            orgRoleDecides(organizationMembers.role),
            sql`(${profiles.activated} IS NULL OR ${profiles.activated} = true)`,
            sql`${profiles.deletedAt} IS NULL`,
          ),
        )
        .orderBy(desc(organizationMembers.createdAt));

      return rows.map((row) => row.id);
    });
  }
}

/** Lets owners and admins decide join requests, including when a legacy row has multiple roles. */
function orgRoleDecides(roleRef: typeof organizationMembers.role): SQL {
  return orgRoleIncludes(roleRef, ["owner", "admin"]);
}

/** Matches roles in canonical and comma-separated legacy values. */
function orgRoleIncludes(
  roleRef: typeof organizationMembers.role,
  acceptedRoles: readonly string[],
): SQL {
  const acceptedRoleList = sql.join(
    acceptedRoles.map((role) => sql`${role}`),
    sql`, `,
  );
  return sql`EXISTS (
    SELECT 1 FROM unnest(string_to_array(${roleRef}, ',')) AS role_token
    WHERE trim(role_token) IN (${acceptedRoleList})
  )`;
}
