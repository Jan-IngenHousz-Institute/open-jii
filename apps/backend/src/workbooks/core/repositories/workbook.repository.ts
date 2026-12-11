import { Injectable, Inject } from "@nestjs/common";

import type { Visibility } from "@repo/api/domains/visibility/visibility.schema";
import type { WorkbookSort } from "@repo/api/domains/workbook/workbook.schema";
import type { ResourceScope } from "@repo/api/shared/listing";
import {
  and,
  asc,
  deleteResourceGrants,
  desc,
  ensurePersonalOrganization,
  eq,
  experiments,
  getTableColumns,
  ilike,
  inArray,
  isNotNull,
  isNull,
  macros,
  ne,
  or,
  profiles,
  protocols,
  resourceVisits,
  sql,
  workbookVersions,
  workbooks,
} from "@repo/database";
import type { DatabaseInstance, SQL } from "@repo/database";

import {
  activityTotalsSource,
  activityTotalSql,
  sortsByActivity,
} from "../../../common/utils/activity-sort";
import { AppError, Result, tryCatch } from "../../../common/utils/fp-utils";
import {
  crossTableBonus,
  escapeLike,
  ftsMatch,
  ftsRank,
  searchScore,
} from "../../../common/utils/fts";
import { owningOrganizationNameSql } from "../../../common/utils/owning-organization";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import {
  accessibleResourceCondition,
  relatedResourceCondition,
  resourceRoleExpression,
  resourceTierExpression,
} from "../../../common/utils/resource-access-scope";
import type { ResourceRoleName } from "../../../common/utils/resource-access-scope";
import { lockStaffedResource, seedCreatorControl } from "../../../sharing/core/resource-staffing";
import {
  CreateWorkbookDto,
  UpdateWorkbookDto,
  WorkbookDto,
  WorkbookListItemDto,
} from "../models/workbook.model";

export interface WorkbookFilter {
  search?: string;
  scope?: ResourceScope;
  userId?: string;
  /** Narrow to one owning organization (the org profile's resources showcase). */
  organizationId?: string;
  sort?: WorkbookSort;
  visibilities?: Visibility[];
}

/** A listing row plus its relevance score, which global search merges on across types. */
export type WorkbookSearchRow = WorkbookListItemDto & { score: number };

export type RecentlyOpenedWorkbookRow = Pick<typeof workbooks.$inferSelect, "id" | "name"> & {
  latestVersion: number | null;
  openedAt: Date;
  callerRole: ResourceRoleName | null;
};

// All workbook columns except the internal full-text `search_vector` (never returned to clients).
const { searchVector: _workbookSearchVector, ...workbookColumns } = getTableColumns(workbooks);

// List queries additionally drop `cells`: the list contract doesn't expose them and
// they are by far the heaviest column.
const { cells: _workbookCells, ...workbookListColumns } = workbookColumns;
const experimentCountAlias = "experiment_count";

// Null until the workbook's first version is published.
function latestVersionSql() {
  return sql<
    number | null
  >`(select max(${workbookVersions.version}) from ${workbookVersions} where ${workbookVersions.workbookId} = ${workbooks.id})`;
}

function visibleExperimentCondition(database: DatabaseInstance, userId?: string, forSearch = false) {
  return and(
    ne(experiments.status, "archived"),
    accessibleResourceCondition({
      forSearch,
      database,
      resourceType: "experiment",
      resourceIdColumn: experiments.id,
      organizationIdColumn: experiments.organizationId,
      visibilityColumn: experiments.visibility,
      userId,
    }),
  );
}

function experimentCountSql(database: DatabaseInstance, userId?: string) {
  return sql<number>`(
    select count(*)::int from ${experiments}
    where ${experiments.workbookId} = ${workbooks.id}
      and ${visibleExperimentCondition(database, userId)}
  )`.mapWith(Number);
}

// Cells grouped by raw `type` for list badges. Computed in SQL on purpose: it works
// for rows whose cells no longer parse under the current contract, which is exactly
// when the list must keep rendering.
function cellTypeCountsSql() {
  return sql<Record<string, number>>`(
    select case when jsonb_typeof(${workbooks.cells}) = 'array'
      then coalesce((
        select jsonb_object_agg(t.cell_type, t.cnt)
        from (
          select coalesce(cell->>'type', 'unknown') as cell_type, count(*)::int as cnt
          from jsonb_array_elements(${workbooks.cells}) as cell
          group by 1
        ) t
      ), '{}'::jsonb)
      else '{}'::jsonb
    end
  )`;
}

function toWorkbookRow(result: {
  workbooks: unknown;
  firstName: string | null;
  lastName: string | null;
  experimentCount: number;
  cellTypeCounts: WorkbookListItemDto["cellTypeCounts"];
  score: number;
}): WorkbookSearchRow {
  const augmented = result.workbooks as WorkbookSearchRow;
  const { firstName, lastName } = result;
  augmented.createdByName = firstName && lastName ? `${firstName} ${lastName}` : undefined;
  augmented.experimentCount = result.experimentCount;
  augmented.cellTypeCounts = result.cellTypeCounts;
  augmented.score = result.score;
  return augmented;
}

@Injectable()
export class WorkbookRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async create(
    data: CreateWorkbookDto,
    userId: string,
    targetOrganizationId?: string | null,
  ): Promise<Result<WorkbookDto[]>> {
    return tryCatch(async () => {
      // Own the workbook with the requested target org (fallback: the creator's personal org).
      const organizationId =
        targetOrganizationId ?? (await ensurePersonalOrganization(this.database, { id: userId }));
      return this.database.transaction(async (tx) => {
        const results = await tx
          .insert(workbooks)
          .values({
            ...data,
            createdBy: userId,
            organizationId,
          })
          .returning(workbookColumns);

        await seedCreatorControl(tx, "workbook", results[0].id, organizationId, userId);

        return results as WorkbookDto[];
      });
    });
  }

  private matchingCells(kind: "protocol" | "macro", search: string, filter: WorkbookFilter) {
    const child = kind === "protocol" ? protocols : macros;
    const visibleMatch = and(
      ftsMatch(child.searchVector, child.name, search),
      accessibleResourceCondition({
        forSearch: !filter.organizationId,
        database: this.database,
        resourceType: kind,
        resourceIdColumn: child.id,
        organizationIdColumn: child.organizationId,
        visibilityColumn: child.visibility,
        userId: filter.userId,
      }),
    );

    // A legacy cell may contain an invalid reference or a stale name. Only a live ID can match.
    const idKey = kind === "protocol" ? "protocolId" : "macroId";
    const ref = sql`cell->'payload'->>${idKey}`;
    const uuid = "[0-9a-f]{4}(-?[0-9a-f]{4}){7}";
    const validRef = `^(${uuid}|[{]${uuid}[}])$`;
    const parsed = sql`case when ${ref} ~* ${validRef} then (${ref})::uuid end`;

    // Organization pages can probe the primary key. For broad searches PostgreSQL can hash
    // the visible IDs once. Compare ordinary UUIDs as text to avoid a regex on every cell.
    const match = filter.organizationId
      ? sql`exists (select 1 from ${child} where ${child.id} = ${parsed} and ${visibleMatch})`
      : sql`case when ${ref} like '________-____-____-____-____________' then lower(${ref})
                 else (${parsed})::text end in (select ${child.id}::text from ${child} where ${visibleMatch})`;

    return sql<boolean | null>`bool_or(${match}) filter (where cell->>'type' = ${kind})`;
  }

  private linkedMatches(search: string, filter: WorkbookFilter, scope: SQL | undefined) {
    // Restrict an organization page to its own workbook keys before matching experiment text.
    // The linked experiment itself can belong to another organization.
    const experimentsWithMatches = this.database
      .select({ id: experiments.workbookId })
      .from(experiments)
      .where(
        and(
          isNotNull(experiments.workbookId),
          filter.organizationId ? eq(experiments.workbookId, workbooks.id) : undefined,
          visibleExperimentCondition(this.database, filter.userId, true),
          ftsMatch(experiments.searchVector, experiments.name, search),
        ),
      );

    // Group after applying scope so filtering and scoring share one pass over visible cells.
    // The left join keeps workbooks with no references eligible for a direct match.
    return this.database
      .select({
        id: workbooks.id,
        experiment: inArray(workbooks.id, experimentsWithMatches).as("experiment_match"),
        protocol: this.matchingCells("protocol", search, filter).as("protocol_match"),
        macro: this.matchingCells("macro", search, filter).as("macro_match"),
      })
      .from(workbooks)
      .leftJoinLateral(
        sql`jsonb_array_elements(case when jsonb_typeof(${workbooks.cells}) = 'array'
                                    then ${workbooks.cells} end) as cell`,
        sql`cell->>'type' in ('protocol', 'macro')`,
      )
      .where(scope)
      .groupBy(workbooks.id)
      .as("linked");
  }

  /**
   * Shared shape behind the array and paginated listings, so both apply identical
   * scoping, ranking and ordering and the count matches the rows exactly.
   */
  private buildListing(filter: WorkbookFilter = {}, activityTotals?: ReadonlyMap<string, number>) {
    const conditions: (SQL | undefined)[] = [];

    const { search } = filter;
    const useGrantSets = !!search && !filter.organizationId;
    // Creator name matched at query time alongside the name/description vector. Deactivated or
    // deleted creators are excluded from name matching.
    const creatorName = sql<string>`(${profiles.firstName} || ' ' || ${profiles.lastName})`;
    const creatorMatch = (term: string) =>
      sql`(${profiles.activated} = true AND ${isNull(profiles.deletedAt)} AND ${ilike(creatorName, `%${escapeLike(term)}%`)})`;

    // Unconditional, the `related` view included: a view may narrow what the caller
    // sees but must never widen it. Authorship is not an access path, so a creator
    // since removed from the owning org must not get the body back through a listing.
    const accessScope = accessibleResourceCondition({
      forSearch: useGrantSets,
      database: this.database,
      resourceType: "workbook",
      resourceIdColumn: workbooks.id,
      organizationIdColumn: workbooks.organizationId,
      visibilityColumn: workbooks.visibility,
      userId: filter.userId,
    });
    if (accessScope) {
      conditions.push(accessScope);
    }

    // Applied on top of the access scope, never instead of it: an org's page shows
    // each viewer exactly the rows they could already reach.
    if (filter.organizationId) {
      conditions.push(eq(workbooks.organizationId, filter.organizationId));
    }

    if (filter.visibilities?.length) {
      conditions.push(inArray(workbooks.visibility, filter.visibilities));
    }

    if (filter.scope === "related") {
      // "Mine": authorship plus every path tying the caller to the row personally.
      // Without a caller nothing resolves, so the scope admits nothing.
      const related = relatedResourceCondition({
        database: this.database,
        resourceType: "workbook",
        resourceIdColumn: workbooks.id,
        organizationIdColumn: workbooks.organizationId,
        userId: filter.userId,
      });
      conditions.push(
        filter.userId ? or(related, eq(workbooks.createdBy, filter.userId)) : sql`false`,
      );
    }

    const scope = and(...conditions);
    const linked = search ? this.linkedMatches(search, filter, scope) : undefined;
    const relatedMatches =
      linked && search
        ? [
            creatorMatch(search),
            sql`${linked.experiment}`,
            sql`${linked.protocol}`,
            sql`${linked.macro}`,
          ]
        : [];
    const where = search
      ? or(ftsMatch(workbooks.searchVector, workbooks.name, search), ...relatedMatches)
      : scope;
    const tier = resourceTierExpression({
      forSearch: useGrantSets,
      database: this.database,
      resourceType: "workbook",
      resourceIdColumn: workbooks.id,
      organizationIdColumn: workbooks.organizationId,
      createdByColumn: workbooks.createdBy,
      userId: filter.userId,
    });
    // Browsing has no search term, so it can skip the linked matches entirely.
    const score = (
      search
        ? searchScore(
            sql<number>`(${ftsRank(workbooks.searchVector, workbooks.name, search)} + ${crossTableBonus(...relatedMatches)})`,
            tier,
          )
        : sql<number>`0::int`
    ).as("score");

    // Both orderings end on `id` so paging never drops or repeats a row on ties.
    const authorName = sql<
      string | null
    >`nullif(trim(concat_ws(' ', ${getAnonymizedFirstName()}, ${getAnonymizedLastName()})), '')`;
    const sortFields = {
      name: workbooks.name,
      usedBy: sql.identifier(experimentCountAlias),
      user: authorName,
      updated: workbooks.updatedAt,
      activity: activityTotalSql,
    };
    // Sorted columns fall back to the default order, so ties keep a familiar order.
    const defaultOrder = [desc(tier), asc(workbooks.name), asc(workbooks.id)];
    const orderBy = filter.sort?.length
      ? [
          ...filter.sort.map(
            ({ field, direction }) =>
              sql`${direction === "asc" ? asc(sortFields[field]) : desc(sortFields[field])} nulls last`,
          ),
          ...defaultOrder,
        ]
      : search
        ? [desc(score), asc(workbooks.id)]
        : defaultOrder;

    let rows = this.baseQuery(score, filter.userId);
    if (linked) {
      rows = rows.innerJoin(linked, eq(linked.id, workbooks.id));
    }
    if (sortsByActivity(filter.sort)) {
      const activity = activityTotalsSource(activityTotals ?? new Map());
      rows = rows.leftJoin(activity, sql`${workbooks.id} = activity_totals.id`);
    }
    return { rows: rows.where(where).orderBy(...orderBy), linked, where };
  }

  private baseQuery(score: SQL.Aliased<number>, userId?: string) {
    return this.database
      .select({
        workbooks: workbookListColumns,
        firstName: getAnonymizedFirstName(),
        lastName: getAnonymizedLastName(),
        experimentCount: experimentCountSql(this.database, userId).as(experimentCountAlias),
        cellTypeCounts: cellTypeCountsSql(),
        score,
      })
      .from(workbooks)
      .innerJoin(profiles, eq(workbooks.createdBy, profiles.userId))
      .$dynamic();
  }

  async findAll(
    filter?: WorkbookFilter,
    limit?: number,
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<WorkbookSearchRow[]>> {
    return tryCatch(async () =>
      (await this.findAllQuery(filter, limit, activityTotals)).map(toWorkbookRow),
    );
  }

  findAllQuery(
    filter?: WorkbookFilter,
    limit?: number,
    activityTotals?: ReadonlyMap<string, number>,
  ) {
    const { rows } = this.buildListing(filter, activityTotals);
    return limit === undefined ? rows : rows.limit(limit);
  }

  /**
   * The caller's visited workbooks, most recently opened first. The listing's access
   * condition applies, so a visit the caller can no longer open never comes back.
   */
  async findRecentlyOpened(
    userId: string,
    limit: number,
  ): Promise<Result<RecentlyOpenedWorkbookRow[]>> {
    return tryCatch(() => {
      const callerRole = resourceRoleExpression({
        database: this.database,
        resourceType: "workbook",
        resourceIdColumn: workbooks.id,
        organizationIdColumn: workbooks.organizationId,
        userId,
      });

      return this.database
        .select({
          id: workbooks.id,
          name: workbooks.name,
          latestVersion: latestVersionSql(),
          openedAt: resourceVisits.visitedAt,
          callerRole,
        })
        .from(workbooks)
        .innerJoin(
          resourceVisits,
          and(
            eq(resourceVisits.userId, userId),
            eq(resourceVisits.resourceType, "workbook"),
            eq(resourceVisits.resourceId, workbooks.id),
          ),
        )
        .where(
          accessibleResourceCondition({
            database: this.database,
            resourceType: "workbook",
            resourceIdColumn: workbooks.id,
            organizationIdColumn: workbooks.organizationId,
            visibilityColumn: workbooks.visibility,
            userId,
          }),
        )
        .orderBy(desc(resourceVisits.visitedAt), asc(workbooks.id))
        .limit(limit);
    });
  }

  /** One page plus the total, counted separately so an out-of-range page still reports it. */
  async findPage(
    page: number,
    pageSize: number,
    filter?: WorkbookFilter,
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<{ items: WorkbookSearchRow[]; totalCount: number }>> {
    return tryCatch(async () => {
      const { rows, linked, where } = this.buildListing(filter, activityTotals);
      let total = this.database
        .select({ count: sql<number>`count(*)::int` })
        .from(workbooks)
        .innerJoin(profiles, eq(workbooks.createdBy, profiles.userId))
        .$dynamic();

      if (linked) {
        total = total.innerJoin(linked, eq(linked.id, workbooks.id));
      }

      const [items, [{ count }]] = await Promise.all([
        rows.limit(pageSize).offset((page - 1) * pageSize),
        total.where(where),
      ]);

      return { items: items.map(toWorkbookRow), totalCount: count };
    });
  }

  async findById(id: string, userId?: string): Promise<Result<WorkbookDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({
          workbooks: workbookColumns,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
          organizationName: owningOrganizationNameSql("workbooks"),
          experimentCount: experimentCountSql(this.database, userId),
        })
        .from(workbooks)
        .innerJoin(profiles, eq(workbooks.createdBy, profiles.userId))
        .where(eq(workbooks.id, id))
        .limit(1);

      if (result.length === 0) {
        return null;
      }

      const augmented = result[0].workbooks as WorkbookDto;
      const firstName = result[0].firstName;
      const lastName = result[0].lastName;
      augmented.createdByName = firstName && lastName ? `${firstName} ${lastName}` : undefined;
      augmented.experimentCount = result[0].experimentCount;
      augmented.organizationName = result[0].organizationName;
      return augmented;
    });
  }

  /**
   * The experiments still running an earlier version of the workbook than this one.
   * Nothing can be pinned to a version newer than the one just created, so any other
   * pinned version is an older one.
   */
  async findExperimentsBehindVersion(
    workbookId: string,
    versionId: string,
    exceptExperimentId?: string,
  ): Promise<Result<{ id: string; name: string }[]>> {
    return tryCatch(() =>
      this.database
        .select({ id: experiments.id, name: experiments.name })
        .from(experiments)
        .where(
          and(
            eq(experiments.workbookId, workbookId),
            isNotNull(experiments.workbookVersionId),
            ne(experiments.workbookVersionId, versionId),
            ne(experiments.status, "archived"),
            exceptExperimentId ? ne(experiments.id, exceptExperimentId) : undefined,
          ),
        ),
    );
  }

  async update(id: string, data: UpdateWorkbookDto): Promise<Result<WorkbookDto[]>> {
    return tryCatch(async () => {
      const results = await this.database
        .update(workbooks)
        .set({
          ...data,
        })
        .where(eq(workbooks.id, id))
        .returning(workbookColumns);

      return results as unknown as WorkbookDto[];
    });
  }

  async delete(id: string, allowVisibleAttachmentsFor?: string): Promise<Result<WorkbookDto[]>> {
    return tryCatch(async () => {
      // One transaction: the grants table is polymorphic (no FK cascade) so it must
      // be cleaned by hand, and a delete that failed after a committed cleanup
      // would leave the workbook alive with every grant on it gone — silently
      // stripping collaborators' access while the API reported failure.
      const results = await this.database.transaction(async (tx) => {
        await lockStaffedResource(tx, "workbook", id, "update");

        // The FK would silently detach experiments. Check after locking the workbook
        // so a concurrent attachment cannot slip in before deletion.
        const blockers = await tx
          .select({ id: experiments.id })
          .from(experiments)
          .where(
            and(
              eq(experiments.workbookId, id),
              allowVisibleAttachmentsFor
                ? sql`(${visibleExperimentCondition(this.database, allowVisibleAttachmentsFor)}) is not true`
                : undefined,
            ),
          )
          .limit(1);
        if (blockers.length > 0) {
          throw AppError.conflict("This workbook cannot be deleted.");
        }

        await deleteResourceGrants(tx, "workbook", id);

        return tx.delete(workbooks).where(eq(workbooks.id, id)).returning(workbookColumns);
      });

      return results as unknown as WorkbookDto[];
    });
  }
}
