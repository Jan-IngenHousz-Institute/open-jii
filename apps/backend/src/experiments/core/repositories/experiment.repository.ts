import { Injectable, Inject } from "@nestjs/common";

import type { ExperimentContributor } from "@repo/api/domains/experiment/contributors/experiment-contributors.schema";
import { ExperimentStatus } from "@repo/api/domains/experiment/experiment.schema";
import type {
  ExperimentMembershipStatus,
  ExperimentSort,
} from "@repo/api/domains/experiment/experiment.schema";
import {
  asc,
  desc,
  eq,
  and,
  or,
  ne,
  experiments,
  experimentJoinRequests,
  experimentMembers,
  experimentLocations,
  exists,
  ilike,
  inArray,
  isNull,
  sql,
  profiles,
  alias,
  getTableColumns,
  ensurePersonalOrganization,
  deleteResourceGrants,
  upsertGrant,
  resourceGrants,
  resourceVisits,
} from "@repo/database";
import type { DatabaseInstance, DbOrTx, SQL } from "@repo/database";

import { AuthorizationService } from "../../../authorization/authorization.service";
import {
  activityTotalsSource,
  activityTotalSql,
  sortsByActivity,
} from "../../../common/utils/activity-sort";
import { AppError, Result, tryCatch } from "../../../common/utils/fp-utils";
import { escapeLike } from "../../../common/utils/fts";
import { owningOrganizationNameSql } from "../../../common/utils/owning-organization";
import {
  getAnonymizedAvatarUrl,
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import {
  contributingResourceCondition,
  readingResourceCondition,
  resourceRoleExpression,
} from "../../../common/utils/resource-access-scope";
import type { ResourceRoleName } from "../../../common/utils/resource-access-scope";
import { staleSource } from "../../../common/utils/revision";
import {
  listingOrder,
  listingScope,
  profileMatch,
  rankedSearch,
  readPage,
  resourceColumns,
} from "../../../common/utils/search-listing";
import type { ListingFilter } from "../../../common/utils/search-listing";
import { userIsSelectableGrantee } from "../../../sharing/core/grantee-selectability";
import {
  findOwningOrgOwnerIds,
  lockStaffedResource,
  seedCreatorControl,
} from "../../../sharing/core/resource-staffing";
import {
  CreateExperimentDto,
  UpdateExperimentDto,
  ExperimentDto,
} from "../models/experiment.model";
import { LocationRepository } from "./experiment-location.repository";

export interface ExperimentListFilter extends ListingFilter {
  userId: string;
  statuses?: ExperimentStatus[];
  includeArchived?: boolean;
  sort?: ExperimentSort;
}

/**
 * A listing row plus its relevance score, which global search merges on across
 * types, and the caller's relationship to it.
 */
export type ExperimentSearchRow = ExperimentDto & {
  score: number;
  membershipStatus: ExperimentMembershipStatus;
};

/** A listing row the caller has opened, with when and the role they hold on it. */
export type RecentlyOpenedExperimentRow = Pick<ExperimentDto, "id" | "name" | "status"> & {
  organizationName: string | null;
  openedAt: Date;
  callerRole: ResourceRoleName | null;
};

export type RelatedHomeExperimentRow = ExperimentSearchRow & {
  callerRole: ResourceRoleName | null;
};

/**
 * Contributors plus the experiment's anonymization setting, so no caller can publish
 * identities without first deciding what to do about the flag.
 */
export interface ExperimentCollaborators {
  /** `experiments.anonymize_contributors`: identities must not be published as-is. */
  anonymizeContributors: boolean;
  collaborators: ExperimentContributor[];
}

/** Read plus data contribution. Stored as the grant role `viewer`. */
const COLLABORATOR_GRANT_ROLE = "viewer";

// All experiment columns except the internal full-text `search_vector` (never returned to clients).
const { searchVector: _experimentSearchVector, ...experimentColumns } =
  getTableColumns(experiments);

/**
 * Direct collaborator grants only; org/team reach is unbounded and not a count.
 * One definition, so the listing and the access read cannot disagree. The outer
 * column is qualified by hand: Drizzle only does that when the query has joins.
 */
function experimentMembersCountSql(): SQL<number> {
  return sql<number>`(select count(*)::int from ${resourceGrants}
    where ${resourceGrants.resourceType} = 'experiment'
    and ${resourceGrants.resourceId} = ${sql.identifier("experiments")}.${sql.identifier("id")}
    and ${resourceGrants.granteeType} = 'user')`;
}

@Injectable()
export class ExperimentRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
    private readonly authz: AuthorizationService,
    private readonly locationRepository: LocationRepository,
  ) {}

  /**
   * Insert the experiment, locations, creator control and collaborator grants in one
   * transaction; a failure anywhere leaves no experiment at all. An unselectable
   * `collaboratorUserIds` entry fails the whole create with a 400.
   */
  async create(
    createExperimentDto: CreateExperimentDto,
    userId: string,
    targetOrganizationId?: string | null,
    collaboratorUserIds: string[] = [],
  ): Promise<Result<ExperimentDto[]>> {
    return tryCatch(async () => {
      // Own the experiment with the requested target org, falling back to the
      // creator's personal org so there is never an org-less resource.
      const organizationId =
        targetOrganizationId ?? (await ensurePersonalOrganization(this.database, { id: userId }));
      return this.database.transaction(async (tx) => {
        const results = await tx
          .insert(experiments)
          .values({
            ...createExperimentDto,
            createdBy: userId,
            organizationId,
          })
          .returning(experimentColumns);

        await seedCreatorControl(tx, "experiment", results[0].id, organizationId, userId);
        await this.grantCollaborators(tx, results[0].id, collaboratorUserIds, userId);

        if (createExperimentDto.locations?.length) {
          const locations = await this.locationRepository.createMany(
            createExperimentDto.locations.map((location) => ({
              ...location,
              experimentId: results[0].id,
            })),
            tx,
          );
          if (locations.isFailure()) throw AppError.badRequest("Failed to associate locations");
        }

        return results;
      });
    });
  }

  /**
   * Direct `viewer` grants for collaborators picked at create time. Grantees are
   * validated first: `resource_grants` has no FK on `grantee_id`, so an unchecked
   * write would store a row for a uuid naming nobody. Non-destructive: an existing
   * grant is left alone, so it never lowers access and needs no staffing guard.
   */
  private async grantCollaborators(
    tx: DbOrTx,
    experimentId: string,
    userIds: string[],
    createdBy: string,
  ): Promise<void> {
    if (userIds.length === 0) return;

    for (const userId of userIds) {
      if (!(await userIsSelectableGrantee(tx, userId))) {
        throw AppError.badRequest("Grantee not found");
      }
    }

    const existing = await tx
      .select({ granteeId: resourceGrants.granteeId })
      .from(resourceGrants)
      .where(
        and(
          eq(resourceGrants.resourceType, "experiment"),
          eq(resourceGrants.resourceId, experimentId),
          eq(resourceGrants.granteeType, "user"),
          inArray(resourceGrants.granteeId, userIds),
        ),
      );
    const alreadyGranted = new Set(existing.map((row) => row.granteeId));

    for (const userId of userIds) {
      if (alreadyGranted.has(userId)) continue;
      await upsertGrant(tx, {
        resourceType: "experiment",
        resourceId: experimentId,
        granteeType: "user",
        granteeId: userId,
        role: COLLABORATOR_GRANT_ROLE,
        createdBy,
      });
    }
  }

  /**
   * Activated grant-holders plus the owning org's owners, and the experiment's
   * `anonymizeContributors` flag. The owners matter because a creator holds no grant
   * on what they create, so grants alone would credit nobody on a personal-workspace
   * experiment. Outer joins so it still reads with no collaborators.
   */
  async listCollaborators(experimentId: string): Promise<Result<ExperimentCollaborators>> {
    return tryCatch(async () => {
      const ownerIds = await findOwningOrgOwnerIds(this.database, "experiment", experimentId);
      const rows = await this.database
        .select({
          anonymizeContributors: experiments.anonymizeContributors,
          createdBy: experiments.createdBy,
          userId: resourceGrants.granteeId,
          // Whether the profile join matched. The name columns below can't answer
          // that; they fall back to "Unknown"/"User" for a NULL row.
          profileUserId: profiles.userId,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
          avatarUrl: getAnonymizedAvatarUrl(),
        })
        .from(experiments)
        .leftJoin(
          resourceGrants,
          and(
            eq(resourceGrants.resourceType, "experiment"),
            eq(resourceGrants.resourceId, experiments.id),
            eq(resourceGrants.granteeType, "user"),
          ),
        )
        .leftJoin(
          profiles,
          and(
            eq(profiles.userId, resourceGrants.granteeId),
            eq(profiles.activated, true),
            isNull(profiles.deletedAt),
          ),
        )
        .where(eq(experiments.id, experimentId));

      // A row without a matched profile is either a grant to an excluded account
      // or the experiment on its own with nobody granted.
      const granted = rows
        .filter(
          (r): r is typeof r & { userId: string } => r.userId !== null && r.profileUserId !== null,
        )
        .map(({ userId, firstName, lastName, avatarUrl }) => ({
          userId,
          firstName,
          lastName,
          avatarUrl,
        }));

      // Credited by relationship, not by a grant row. The creator counts in their
      // own right: creating into an org you merely administer makes you no owner, and
      // crediting that org's owner would put the wrong name on your work.
      const createdBy = rows[0]?.createdBy;
      const relatedIds = [...new Set([...ownerIds, ...(createdBy ? [createdBy] : [])])].filter(
        (id) => !granted.some((collaborator) => collaborator.userId === id),
      );
      const related =
        relatedIds.length === 0
          ? []
          : await this.database
              .select({
                userId: profiles.userId,
                firstName: getAnonymizedFirstName(),
                lastName: getAnonymizedLastName(),
                avatarUrl: getAnonymizedAvatarUrl(),
              })
              .from(profiles)
              .where(
                and(
                  inArray(profiles.userId, relatedIds),
                  eq(profiles.activated, true),
                  isNull(profiles.deletedAt),
                ),
              );

      return {
        anonymizeContributors: rows[0]?.anonymizeContributors ?? false,
        collaborators: [...related, ...granted],
      };
    });
  }

  private relatedMatches(term: string) {
    // The creator join already uses profiles, so collaborator names need a separate alias.
    const member = alias(profiles, "member_profiles");
    const memberMatch = inArray(
      experiments.id,
      this.database
        .select({ id: resourceGrants.resourceId })
        .from(resourceGrants)
        .innerJoin(member, eq(member.userId, resourceGrants.granteeId))
        .where(
          and(
            eq(resourceGrants.resourceType, "experiment"),
            eq(resourceGrants.granteeType, "user"),
            profileMatch(term, member),
          ),
        ),
    );
    const like = `%${escapeLike(term)}%`;
    const { name, country, region, municipality, addressLabel } = experimentLocations;
    const locationMatch = inArray(
      experiments.id,
      this.database
        .select({ id: experimentLocations.experimentId })
        .from(experimentLocations)
        .where(
          or(
            ...[name, country, region, municipality, addressLabel].map((field) =>
              ilike(field, like),
            ),
          ),
        ),
    );
    // A matching member and a matching location share one bonus.
    return [profileMatch(term), sql`(${memberMatch} or ${locationMatch})`];
  }

  listing(filter: ExperimentListFilter, activityTotals?: ReadonlyMap<string, number>) {
    const { userId, statuses, includeArchived, sort } = filter;
    const { scope, tier } = listingScope(this.database, "experiment", filter);
    const search = rankedSearch(experiments, filter.search, tier, (term) =>
      this.relatedMatches(term),
    );
    const where = and(
      scope,
      search.match,
      includeArchived || statuses?.includes("archived")
        ? undefined
        : ne(experiments.status, "archived"),
      statuses?.length ? inArray(experiments.status, statuses) : undefined,
    );

    // Contribution rights, not read access alone, determine the membership badge.
    const isMember =
      contributingResourceCondition(resourceColumns(this.database, "experiment", userId)) ??
      sql`false`;
    // No caller, no relationship to report: the `related` scope below reads `userId`
    // the same defensive way, because callers reach here with it unset.
    const hasPendingRequest = userId
      ? exists(
          this.database
            .select()
            .from(experimentJoinRequests)
            .where(
              and(
                eq(experimentJoinRequests.experimentId, experiments.id),
                eq(experimentJoinRequests.userId, userId),
                eq(experimentJoinRequests.status, "pending"),
              ),
            ),
        )
      : sql`false`;

    const fields = {
      ...experimentColumns,
      score: search.score,
      ownerFirstName: getAnonymizedFirstName(),
      ownerLastName: getAnonymizedLastName(),
      organizationName: owningOrganizationNameSql("experiments"),
      membersCount: experimentMembersCountSql(),
      membershipStatus: sql<ExperimentMembershipStatus>`CASE
        WHEN ${isMember} THEN 'member'
        WHEN ${hasPendingRequest} THEN 'pending_request'
        ELSE 'none'
      END`,
    };

    const orderBy = listingOrder(
      experiments.id,
      search,
      sort,
      {
        name: fields.name,
        status: fields.status,
        owner: sql`nullif(concat_ws(' ', ${fields.ownerFirstName}, ${fields.ownerLastName}), '')`,
        organization: fields.organizationName,
        members: fields.membersCount,
        updated: fields.updatedAt,
        activity: activityTotalSql,
      },
      desc(tier),
      desc(experiments.updatedAt),
    );
    const creator = eq(experiments.createdBy, profiles.userId);
    let rows = this.database
      .select({ ...fields, organizationName: fields.organizationName.as("organization_name") })
      .from(experiments)
      .leftJoin(profiles, creator)
      .$dynamic();
    if (sortsByActivity(sort)) {
      rows = rows.leftJoin(
        activityTotalsSource(activityTotals ?? new Map()),
        sql`${experiments.id} = activity_totals.id`,
      );
    }
    return {
      rows: rows.where(where).orderBy(...orderBy),
      count: () =>
        this.database
          .select({ count: sql<number>`count(*)::int` })
          .from(experiments)
          .leftJoin(profiles, creator)
          .where(where),
      where,
      fields,
    };
  }

  /**
   * Return experiments the caller can access, optionally limited to `limit` rows.
   * `related` scope narrows to personal access paths or authorship without bypassing access checks.
   * Nonempty status and visibility filters match any value within each filter and must both match.
   * Empty arrays apply no restriction; archived rows are hidden unless `statuses` includes
   * `archived` or `filter.includeArchived` is true. `filter.organizationId` narrows by owning
   * organization. Query errors are converted to failure results.
   */
  async findAll(
    filter: ExperimentListFilter,
    limit?: number,
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<ExperimentSearchRow[]>> {
    return tryCatch(() => {
      const { rows } = this.listing(filter, activityTotals);
      return limit === undefined ? rows : rows.limit(limit);
    });
  }

  /**
   * One page plus the total, counted separately so an out-of-range page still reports it.
   * `page` is 1-based and `pageSize` is the maximum row count; neither is validated here.
   * Access, filters and ordering follow {@link findAll}. Query errors become failure results.
   */
  async findPage(
    page: number,
    pageSize: number,
    filter: ExperimentListFilter,
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<{ items: ExperimentSearchRow[]; totalCount: number }>> {
    return tryCatch(() => readPage(this.listing(filter, activityTotals), page, pageSize));
  }

  /**
   * The caller's visited experiments, most recently opened first. The listing's own
   * access conditions apply, so a visit the caller can no longer open, or an archived
   * experiment, never comes back.
   */
  async findRecentlyOpened(
    userId: string,
    limit: number,
  ): Promise<Result<RecentlyOpenedExperimentRow[]>> {
    return tryCatch(() => {
      const { where } = this.listing({ userId });

      const callerRole = resourceRoleExpression({
        database: this.database,
        resourceType: "experiment",
        resourceIdColumn: experiments.id,
        organizationIdColumn: experiments.organizationId,
        userId,
      });

      return this.database
        .select({
          id: experiments.id,
          name: experiments.name,
          status: experiments.status,
          organizationName: owningOrganizationNameSql("experiments"),
          openedAt: resourceVisits.visitedAt,
          callerRole,
        })
        .from(experiments)
        .innerJoin(
          resourceVisits,
          and(
            eq(resourceVisits.userId, userId),
            eq(resourceVisits.resourceType, "experiment"),
            eq(resourceVisits.resourceId, experiments.id),
          ),
        )
        .where(where)
        .orderBy(desc(resourceVisits.visitedAt), asc(experiments.id))
        .limit(limit);
    });
  }

  async findRecentlyUpdatedRelated(
    userId: string,
    limit: number,
  ): Promise<Result<RelatedHomeExperimentRow[]>> {
    return tryCatch(async () => {
      const { where, fields } = this.listing({ userId, scope: "related" });
      const callerRole = resourceRoleExpression({
        database: this.database,
        resourceType: "experiment",
        resourceIdColumn: experiments.id,
        organizationIdColumn: experiments.organizationId,
        userId,
      });

      return this.database
        .select({ ...fields, callerRole })
        .from(experiments)
        .leftJoin(profiles, eq(experiments.createdBy, profiles.userId))
        .where(where)
        .orderBy(desc(experiments.updatedAt), asc(experiments.id))
        .limit(limit);
    });
  }

  async findOne(id: string): Promise<Result<ExperimentDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select(experimentColumns)
        .from(experiments)
        .where(eq(experiments.id, id))
        .limit(1);

      if (result.length === 0) {
        return null;
      }

      return result[0];
    });
  }

  async findByName(name: string): Promise<Result<ExperimentDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select(experimentColumns)
        .from(experiments)
        .where(eq(experiments.name, name))
        .limit(1);

      if (result.length === 0) {
        return null;
      }

      return result[0];
    });
  }

  async changeWorkbook(
    experimentId: string,
    expected: { workbookId: string | null; workbookVersionId?: string | null },
    next: { workbookId: null } | { workbookId: string; workbookVersionId: string },
    refreshFlow: (tx: DbOrTx) => Promise<Result<unknown>>,
  ): Promise<Result<ExperimentDto>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        const updated = await tx
          .update(experiments)
          .set(next)
          .where(
            and(
              eq(experiments.id, experimentId),
              expected.workbookId === null
                ? isNull(experiments.workbookId)
                : eq(experiments.workbookId, expected.workbookId),
              expected.workbookVersionId === undefined
                ? undefined
                : expected.workbookVersionId === null
                  ? isNull(experiments.workbookVersionId)
                  : eq(experiments.workbookVersionId, expected.workbookVersionId),
            ),
          )
          .returning(experimentColumns);
        if (!updated.length) throw staleSource();
        const flow = await refreshFlow(tx);
        if (flow.isFailure()) throw flow.error;
        return updated[0];
      }),
    );
  }

  async update(
    id: string,
    updateExperimentDto: UpdateExperimentDto,
  ): Promise<Result<ExperimentDto[]>> {
    return tryCatch(() =>
      this.database
        .update(experiments)
        .set(updateExperimentDto)
        .where(eq(experiments.id, id))
        .returning(experimentColumns),
    );
  }

  async delete(id: string): Promise<Result<void>> {
    return tryCatch(async () => {
      // Both side tables need cleaning by hand (grants are polymorphic; the roster
      // FK does not cascade). One transaction, or a partial failure strips
      // collaborators while the API reports failure.
      await this.database.transaction(async (tx) => {
        await lockStaffedResource(tx, "experiment", id, "update");

        // Referential only: the roster carries no access, but the FK still blocks.
        await tx.delete(experimentMembers).where(eq(experimentMembers.experimentId, id));

        await deleteResourceGrants(tx, "experiment", id);

        await tx.delete(experiments).where(eq(experiments.id, id));
      });
    });
  }

  /**
   * The caller's relationship to one experiment, from the same `can(contribute)` the
   * guards give. Shared by the access read and the join-code preview so the two can
   * never disagree with each other or with a list row.
   */
  async membershipStatusFor(
    experimentId: string,
    userId: string,
    canContribute: boolean,
  ): Promise<Result<ExperimentMembershipStatus>> {
    return tryCatch(() => this.resolveMembershipStatus(experimentId, userId, canContribute));
  }

  private async resolveMembershipStatus(
    experimentId: string,
    userId: string,
    canContribute: boolean,
  ): Promise<ExperimentMembershipStatus> {
    if (canContribute) {
      return "member";
    }

    // A point lookup: the partial unique index covers exactly this predicate.
    const pending = await this.database
      .select({ id: experimentJoinRequests.id })
      .from(experimentJoinRequests)
      .where(
        and(
          eq(experimentJoinRequests.experimentId, experimentId),
          eq(experimentJoinRequests.userId, userId),
          eq(experimentJoinRequests.status, "pending"),
        ),
      )
      .limit(1);

    return pending.length > 0 ? "pending_request" : "none";
  }

  /**
   * Of `experimentIds`, the ones `can(read)` admits for the caller, in one query. Role-aware
   * like `can()`: a grant or membership whose role carries no read does not count.
   */
  async findReadableIds(experimentIds: string[], userId: string): Promise<Result<string[]>> {
    return tryCatch(async () => {
      if (experimentIds.length === 0) {
        return [];
      }

      const reading = readingResourceCondition({
        database: this.database,
        resourceType: "experiment",
        resourceIdColumn: experiments.id,
        organizationIdColumn: experiments.organizationId,
        userId,
      });

      const rows = await this.database
        .select({ id: experiments.id })
        .from(experiments)
        .where(
          and(
            inArray(experiments.id, experimentIds),
            or(eq(experiments.visibility, "public"), reading),
          ),
        );

      return rows.map((row) => row.id);
    });
  }

  async checkAccess(
    experimentId: string,
    userId: string,
  ): Promise<
    Result<{
      experiment: ExperimentDto | null;
      hasAccess: boolean;
      hasArchiveAccess: boolean;
      isAdmin: boolean;
      canContribute: boolean;
      membershipStatus: ExperimentMembershipStatus;
    }>
  > {
    return tryCatch(async () => {
      const experimentFields = {
        id: experiments.id,
        name: experiments.name,
        description: experiments.description,
        status: experiments.status,
        visibility: experiments.visibility,
        embargoUntil: experiments.embargoUntil,
        anonymizeContributors: experiments.anonymizeContributors,
        workbookId: experiments.workbookId,
        workbookVersionId: experiments.workbookVersionId,
        organizationId: experiments.organizationId,
        createdAt: experiments.createdAt,
        createdBy: experiments.createdBy,
        updatedAt: experiments.updatedAt,
        ownerFirstName: getAnonymizedFirstName(),
        ownerLastName: getAnonymizedLastName(),
        organizationName: owningOrganizationNameSql("experiments"),
        membersCount: experimentMembersCountSql(),
      };

      const result = await this.database
        .select({ experiment: experimentFields })
        .from(experiments)
        .innerJoin(profiles, eq(experiments.createdBy, profiles.userId))
        .where(eq(experiments.id, experimentId))
        .limit(1);

      if (result.length === 0) {
        return {
          experiment: null,
          hasAccess: false,
          isAdmin: false,
          hasArchiveAccess: false,
          canContribute: false,
          membershipStatus: "none" as const,
        };
      }

      const { experiment } = result[0];

      // All three from can(), so access is decided in one place. `canContribute`
      // gates measurements and annotations: public and plain org membership read only.
      const [read, contribute, manage] = await Promise.all([
        this.authz.can(userId, {
          resourceType: "experiment",
          resourceId: experimentId,
          action: "read",
        }),
        this.authz.can(userId, {
          resourceType: "experiment",
          resourceId: experimentId,
          action: "contribute",
        }),
        this.authz.can(userId, {
          resourceType: "experiment",
          resourceId: experimentId,
          action: "manage",
        }),
      ]);

      const isAdmin = manage.allow;
      // Archived experiments are read-only: even admins lose write access.
      const hasArchiveAccess = experiment.status === "archived" ? false : isAdmin;

      return {
        experiment,
        hasAccess: read.allow,
        isAdmin,
        hasArchiveAccess,
        canContribute: contribute.allow,
        membershipStatus: await this.resolveMembershipStatus(
          experimentId,
          userId,
          contribute.allow,
        ),
      };
    });
  }

  /**
   * Find all private experiments where the embargo period has expired
   * Uses embargoUntil field and compares with current UTC time.
   * An experiment is expired if (now() AT TIME ZONE 'UTC') > embargoUntil.
   */
  async findExpiredEmbargoes(): Promise<Result<ExperimentDto[]>> {
    return tryCatch(async () => {
      const result = await this.database
        .select(experimentColumns)
        .from(experiments)
        .where(
          and(
            // Only private experiments
            eq(experiments.visibility, "private"),
            // Where current UTC date > embargoUntil
            sql`(now() AT TIME ZONE 'UTC') > ${experiments.embargoUntil}`,
          ),
        );

      return result;
    });
  }
}
