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
import type { DatabaseInstance, SQL, SQLWrapper } from "@repo/database";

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

// A cell can retain a stale name. Only a visible, live child can supply a match.
function matchesCell(cellType: "protocol" | "macro", ids: SQLWrapper) {
  const idKey = cellType === "protocol" ? "protocolId" : "macroId";
  // This scan can reach legacy cells outside the visible page. An invalid reference
  // must not prevent a search for a different workbook.
  const uuid = "[0-9a-f]{4}(-?[0-9a-f]{4}){7}";
  const validRef = `^(${uuid}|[{]${uuid}[}])$`;
  const ref = sql`cell->'payload'->>${idKey}`;
  return sql`${workbooks.id} in (
    select w.id from ${workbooks} w
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(w.cells) = 'array' then w.cells end
    ) as cell
    where cell->>'type' = ${cellType}
      and case when ${ref} ~* ${validRef}
               then (${ref})::uuid end in ${ids}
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

  /**
   * Shared shape behind the array and paginated listings, so both apply identical
   * scoping, ranking and ordering and the count matches the rows exactly.
   */
  private buildListing(filter?: WorkbookFilter, activityTotals?: ReadonlyMap<string, number>) {
    {
      const conditions: (SQL | undefined)[] = [];

      const search = filter?.search;
      // Creator name matched at query time alongside the name/description vector. Deactivated or
      // deleted creators are excluded from name matching.
      const creatorName = sql<string>`(${profiles.firstName} || ' ' || ${profiles.lastName})`;
      const creatorMatch = (term: string) =>
        sql`(${profiles.activated} = true AND ${isNull(profiles.deletedAt)} AND ${ilike(creatorName, `%${escapeLike(term)}%`)})`;
      const linkedExperimentMatch = (term: string) =>
        inArray(
          workbooks.id,
          this.database
            .select({ id: experiments.workbookId })
            .from(experiments)
            .where(
              and(
                isNotNull(experiments.workbookId),
                visibleExperimentCondition(this.database, filter?.userId, true),
                ftsMatch(experiments.searchVector, experiments.name, term),
              ),
            ),
        );

      const linkedProtocolMatch = (term: string) =>
        matchesCell(
          "protocol",
          this.database
            .select({ id: protocols.id })
            .from(protocols)
            .where(
              and(
                ftsMatch(protocols.searchVector, protocols.name, term),
                accessibleResourceCondition({
                  forSearch: true,
                  database: this.database,
                  resourceType: "protocol",
                  resourceIdColumn: protocols.id,
                  organizationIdColumn: protocols.organizationId,
                  visibilityColumn: protocols.visibility,
                  userId: filter?.userId,
                }),
              ),
            ),
        );
      const linkedMacroMatch = (term: string) =>
        matchesCell(
          "macro",
          this.database
            .select({ id: macros.id })
            .from(macros)
            .where(
              and(
                ftsMatch(macros.searchVector, macros.name, term),
                accessibleResourceCondition({
                  forSearch: true,
                  database: this.database,
                  resourceType: "macro",
                  resourceIdColumn: macros.id,
                  organizationIdColumn: macros.organizationId,
                  visibilityColumn: macros.visibility,
                  userId: filter?.userId,
                }),
              ),
            ),
        );

      if (search) {
        conditions.push(
          sql`(${ftsMatch(workbooks.searchVector, workbooks.name, search)} OR ${creatorMatch(search)} OR ${linkedExperimentMatch(search)} OR ${linkedProtocolMatch(search)} OR ${linkedMacroMatch(search)})`,
        );
      }

      // Unconditional, the `related` view included: a view may narrow what the caller
      // sees but must never widen it. Authorship is not an access path, so a creator
      // since removed from the owning org must not get the body back through a listing.
      const accessScope = accessibleResourceCondition({
        forSearch: !!search,
        database: this.database,
        resourceType: "workbook",
        resourceIdColumn: workbooks.id,
        organizationIdColumn: workbooks.organizationId,
        visibilityColumn: workbooks.visibility,
        userId: filter?.userId,
      });
      if (accessScope) {
        conditions.push(accessScope);
      }

      // Applied on top of the access scope, never instead of it: an org's page shows
      // each viewer exactly the rows they could already reach.
      if (filter?.organizationId) {
        conditions.push(eq(workbooks.organizationId, filter.organizationId));
      }

      if (filter?.visibilities?.length) {
        conditions.push(inArray(workbooks.visibility, filter.visibilities));
      }

      if (filter?.scope === "related") {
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

      const tier = resourceTierExpression({
        forSearch: !!search,
        database: this.database,
        resourceType: "workbook",
        resourceIdColumn: workbooks.id,
        organizationIdColumn: workbooks.organizationId,
        createdByColumn: workbooks.createdBy,
        userId: filter?.userId,
      });
      // Browsing has no search term, so it can skip the linked matches entirely.
      const score = (
        search
          ? searchScore(
              sql<number>`(${ftsRank(workbooks.searchVector, workbooks.name, search)} + ${crossTableBonus(
                creatorMatch(search),
                linkedExperimentMatch(search),
                linkedProtocolMatch(search),
                linkedMacroMatch(search),
              )})`,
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
      const orderBy = filter?.sort?.length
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

      const where = conditions.length > 0 ? and(...conditions) : undefined;

      return {
        where,
        orderBy,
        score,
        activitySource: sortsByActivity(filter?.sort)
          ? activityTotalsSource(activityTotals ?? new Map())
          : null,
      };
    }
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
    const { where, orderBy, score, activitySource } = this.buildListing(filter, activityTotals);

    let query = this.baseQuery(score, filter?.userId);
    if (activitySource) {
      query = query.leftJoin(activitySource, sql`${workbooks.id} = activity_totals.id`);
    }
    if (where) {
      query = query.where(where);
    }
    query = query.orderBy(...orderBy);
    if (limit !== undefined) {
      query = query.limit(limit);
    }

    return query;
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
      const { where, orderBy, score, activitySource } = this.buildListing(filter, activityTotals);

      let rows = this.baseQuery(score, filter?.userId);
      if (activitySource) {
        rows = rows.leftJoin(activitySource, sql`${workbooks.id} = activity_totals.id`);
      }
      let total = this.database
        .select({ count: sql<number>`count(*)::int` })
        .from(workbooks)
        .innerJoin(profiles, eq(workbooks.createdBy, profiles.userId))
        .$dynamic();

      if (where) {
        rows = rows.where(where);
        total = total.where(where);
      }

      const [items, [{ count }]] = await Promise.all([
        rows
          .orderBy(...orderBy)
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        total,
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
