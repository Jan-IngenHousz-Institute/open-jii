import { Injectable, Inject } from "@nestjs/common";

import type {
  ProtocolFamily,
  ProtocolFilter,
  ProtocolSort,
} from "@repo/api/domains/protocol/protocol.schema";
import type { Visibility } from "@repo/api/domains/visibility/visibility.schema";
import type { ResourceScope } from "@repo/api/shared/listing";
import {
  and,
  asc,
  deleteResourceGrants,
  desc,
  eq,
  ilike,
  isNull,
  inArray,
  or,
  protocolMacros,
  protocols,
  macros,
  resourceVisits,
  users,
  sql,
  getTableColumns,
  ensurePersonalOrganization,
} from "@repo/database";
import { profiles } from "@repo/database";
import type { DatabaseInstance, SQL } from "@repo/database";

import {
  activityTotalsSource,
  activityTotalSql,
  sortsByActivity,
} from "../../../common/utils/activity-sort";
import { Result, success, tryCatch } from "../../../common/utils/fp-utils";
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
import { CreateProtocolDto, UpdateProtocolDto, ProtocolDto } from "../models/protocol.model";

// All protocol columns except the internal full-text `search_vector` (never returned to clients).
const { searchVector: _protocolSearchVector, ...protocolColumns } = getTableColumns(protocols);

/** A listing row plus its relevance score, which global search merges on across types. */
export type ProtocolSearchRow = ProtocolDto & { score: number };

export type PaginatedProtocolRow = ProtocolSearchRow & { compatibleMacroCount: number };

export type RecentlyOpenedProtocolRow = Pick<
  typeof protocols.$inferSelect,
  "id" | "name" | "family"
> & {
  openedAt: Date;
  callerRole: ResourceRoleName | null;
};

function toProtocolRow(result: {
  protocols: unknown;
  firstName: string | null;
  lastName: string | null;
  score: number;
}): ProtocolSearchRow {
  const augmentedResult = result.protocols as ProtocolSearchRow;
  const { firstName, lastName } = result;
  augmentedResult.createdByName = firstName && lastName ? `${firstName} ${lastName}` : undefined;
  augmentedResult.score = result.score;
  return augmentedResult;
}

export interface ProtocolListFilter {
  families?: ProtocolFamily[];
  visibilities?: Visibility[];
}

@Injectable()
export class ProtocolRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async create(
    createProtocolDto: CreateProtocolDto,
    userId: string,
    targetOrganizationId?: string | null,
  ): Promise<Result<ProtocolDto[]>> {
    return tryCatch(async () => {
      // Own the protocol with the requested target org (fallback: the creator's personal org).
      const organizationId =
        targetOrganizationId ?? (await ensurePersonalOrganization(this.database, { id: userId }));
      return this.database.transaction(async (tx) => {
        const results = await tx
          .insert(protocols)
          .values({
            ...createProtocolDto,
            createdBy: userId,
            organizationId,
          })
          .returning(protocolColumns);

        await seedCreatorControl(tx, "protocol", results[0].id, organizationId, userId);

        return results as ProtocolDto[];
      });
    });
  }

  private macroCountSql(userId?: string) {
    const accessScope = accessibleResourceCondition({
      database: this.database,
      resourceType: "macro",
      resourceIdColumn: macros.id,
      organizationIdColumn: macros.organizationId,
      visibilityColumn: macros.visibility,
      userId,
    });
    return sql<number>`(select count(*)::int from ${protocolMacros}
      inner join ${macros} on ${protocolMacros.macroId} = ${macros.id}
      where ${protocolMacros.protocolId} = ${protocols.id} and ${accessScope})`;
  }

  /**
   * Shared shape behind the array and paginated listings, so both apply identical
   * scoping, ranking and ordering and the count matches the rows exactly.
   */
  private buildListing(
    search?: ProtocolFilter,
    scope?: ResourceScope,
    userId?: string,
    organizationId?: string,
    sort?: ProtocolSort,
    filter?: ProtocolListFilter,
    activityTotals?: ReadonlyMap<string, number>,
  ) {
    {
      const conditions: (SQL | undefined)[] = [];

      // Creator name + family enum matched at query time (alongside the name/description vector).
      // Deactivated/deleted creators are excluded from name matching.
      const creatorName = sql<string>`(${profiles.firstName} || ' ' || ${profiles.lastName})`;
      const creatorMatch = (term: string) =>
        sql`(${profiles.activated} = true AND ${isNull(profiles.deletedAt)} AND ${ilike(creatorName, `%${escapeLike(term)}%`)})`;
      const familyText = sql<string>`${protocols.family}::text`;

      if (search) {
        conditions.push(
          sql`(${ftsMatch(protocols.searchVector, protocols.name, search)} OR ${creatorMatch(search)} OR ${ilike(familyText, `%${escapeLike(search)}%`)})`,
        );
      }

      const accessScope = accessibleResourceCondition({
        forSearch: !!search,
        database: this.database,
        resourceType: "protocol",
        resourceIdColumn: protocols.id,
        organizationIdColumn: protocols.organizationId,
        visibilityColumn: protocols.visibility,
        userId: userId,
      });
      if (accessScope) {
        conditions.push(accessScope);
      }

      // Narrow to one owning organization (the org profile's resources showcase).
      // Applied on top of the access scope, never instead of it.
      if (organizationId) {
        conditions.push(eq(protocols.organizationId, organizationId));
      }

      if (scope === "related") {
        // "Mine": authorship plus every path tying the caller to the row personally.
        // Without a caller nothing resolves, so the scope admits nothing.
        const related = relatedResourceCondition({
          database: this.database,
          resourceType: "protocol",
          resourceIdColumn: protocols.id,
          organizationIdColumn: protocols.organizationId,
          userId,
        });
        conditions.push(userId ? or(related, eq(protocols.createdBy, userId)) : sql`false`);
      }

      if (filter?.families?.length) {
        conditions.push(inArray(protocols.family, filter.families));
      }
      if (filter?.visibilities?.length) {
        conditions.push(inArray(protocols.visibility, filter.visibilities));
      }

      const tier = resourceTierExpression({
        forSearch: !!search,
        database: this.database,
        resourceType: "protocol",
        resourceIdColumn: protocols.id,
        organizationIdColumn: protocols.organizationId,
        createdByColumn: protocols.createdBy,
        userId,
      });
      // Browsing has no term to rank against, so it skips the scoring probes entirely.
      const score = (
        search
          ? searchScore(
              sql<number>`(${ftsRank(protocols.searchVector, protocols.name, search)} + ${crossTableBonus(
                sql`(${creatorMatch(search)} OR ${ilike(familyText, `%${escapeLike(search)}%`)})`,
              )})`,
              tier,
            )
          : sql<number>`0::int`
      ).as("score");

      const compatibleMacroCount = this.macroCountSql(userId);
      const sortFields = {
        name: protocols.name,
        family: familyText,
        macros: compatibleMacroCount,
        updated: protocols.updatedAt,
        activity: activityTotalSql,
      };
      // Browse keeps tiers strict, with the curated `sortOrder` surviving as a
      // within-tier tiebreak. Every ordering ends on `id` so paging is stable.
      // Sorted columns fall back to the default order, so ties keep a familiar order.
      const defaultOrder = [
        desc(tier),
        asc(protocols.sortOrder),
        asc(protocols.name),
        asc(protocols.id),
      ];
      const orderBy = sort?.length
        ? [
            ...sort.map(
              ({ field, direction }) =>
                sql`${direction === "asc" ? asc(sortFields[field]) : desc(sortFields[field])} nulls last`,
            ),
            ...defaultOrder,
          ]
        : search
          ? [desc(score), asc(protocols.id)]
          : defaultOrder;

      const where = conditions.length > 0 ? and(...conditions) : undefined;

      return {
        where,
        orderBy,
        score,
        compatibleMacroCount,
        activitySource: sortsByActivity(sort)
          ? activityTotalsSource(activityTotals ?? new Map())
          : null,
      };
    }
  }

  private baseQuery<T extends Record<string, SQL> = Record<never, never>>(
    score: SQL.Aliased<number>,
    extra: T = {} as T,
  ) {
    return this.database
      .select({
        protocols: protocolColumns,
        firstName: getAnonymizedFirstName(),
        lastName: getAnonymizedLastName(),
        score,
        ...extra,
      })
      .from(protocols)
      .innerJoin(profiles, eq(protocols.createdBy, profiles.userId))
      .$dynamic();
  }

  async findAll(
    search?: ProtocolFilter,
    scope?: ResourceScope,
    userId?: string,
    limit?: number,
    organizationId?: string,
    sort?: ProtocolSort,
    filter?: ProtocolListFilter,
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<ProtocolSearchRow[]>> {
    return tryCatch(async () =>
      (
        await this.findAllQuery(
          search,
          scope,
          userId,
          limit,
          organizationId,
          sort,
          filter,
          activityTotals,
        )
      ).map(toProtocolRow),
    );
  }

  findAllQuery(
    search?: ProtocolFilter,
    scope?: ResourceScope,
    userId?: string,
    limit?: number,
    organizationId?: string,
    sort?: ProtocolSort,
    filter?: ProtocolListFilter,
    activityTotals?: ReadonlyMap<string, number>,
  ) {
    const { where, orderBy, score, activitySource } = this.buildListing(
      search,
      scope,
      userId,
      organizationId,
      sort,
      filter,
      activityTotals,
    );

    let query = this.baseQuery(score);
    if (activitySource) {
      query = query.leftJoin(activitySource, sql`${protocols.id} = activity_totals.id`);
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
   * The caller's visited protocols, most recently opened first. The listing's access
   * condition applies, so a visit the caller can no longer open never comes back.
   */
  async findRecentlyOpened(
    userId: string,
    limit: number,
  ): Promise<Result<RecentlyOpenedProtocolRow[]>> {
    return tryCatch(() => {
      const callerRole = resourceRoleExpression({
        database: this.database,
        resourceType: "protocol",
        resourceIdColumn: protocols.id,
        organizationIdColumn: protocols.organizationId,
        userId,
      });

      return this.database
        .select({
          id: protocols.id,
          name: protocols.name,
          family: protocols.family,
          openedAt: resourceVisits.visitedAt,
          callerRole,
        })
        .from(protocols)
        .innerJoin(
          resourceVisits,
          and(
            eq(resourceVisits.userId, userId),
            eq(resourceVisits.resourceType, "protocol"),
            eq(resourceVisits.resourceId, protocols.id),
          ),
        )
        .where(
          accessibleResourceCondition({
            database: this.database,
            resourceType: "protocol",
            resourceIdColumn: protocols.id,
            organizationIdColumn: protocols.organizationId,
            visibilityColumn: protocols.visibility,
            userId,
          }),
        )
        .orderBy(desc(resourceVisits.visitedAt), asc(protocols.id))
        .limit(limit);
    });
  }

  /** One page plus the total, counted separately so an out-of-range page still reports it. */
  async findPage(
    page: number,
    pageSize: number,
    search?: ProtocolFilter,
    scope?: ResourceScope,
    userId?: string,
    organizationId?: string,
    sort?: ProtocolSort,
    filter?: ProtocolListFilter,
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<{ items: PaginatedProtocolRow[]; totalCount: number }>> {
    return tryCatch(async () => {
      const { where, orderBy, score, activitySource, compatibleMacroCount } = this.buildListing(
        search,
        scope,
        userId,
        organizationId,
        sort,
        filter,
        activityTotals,
      );

      let rows = this.baseQuery(score, { compatibleMacroCount });
      if (activitySource) {
        rows = rows.leftJoin(activitySource, sql`${protocols.id} = activity_totals.id`);
      }
      let total = this.database
        .select({ count: sql<number>`count(*)::int` })
        .from(protocols)
        .innerJoin(profiles, eq(protocols.createdBy, profiles.userId))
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

      return {
        items: items.map((item) => ({
          ...toProtocolRow(item),
          compatibleMacroCount: item.compatibleMacroCount,
        })),
        totalCount: count,
      };
    });
  }

  async findByIds(ids: string[]): Promise<Result<Map<string, ProtocolDto>>> {
    if (ids.length === 0) return success(new Map());
    return tryCatch(async () => {
      const rows = await this.database
        .select(protocolColumns)
        .from(protocols)
        .where(inArray(protocols.id, ids));
      return new Map(rows.map((row) => [row.id, row as ProtocolDto]));
    });
  }

  async findOne(id: string): Promise<Result<ProtocolDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({
          protocols: protocolColumns,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
          organizationName: owningOrganizationNameSql("protocols"),
        })
        .from(protocols)
        .innerJoin(profiles, eq(protocols.createdBy, profiles.userId))
        .where(eq(protocols.id, id))
        .limit(1);

      if (result.length === 0) {
        return null;
      }

      const augmentedResult = result[0].protocols as ProtocolDto;
      const firstName = result[0].firstName;
      const lastName = result[0].lastName;
      augmentedResult.createdByName =
        firstName && lastName ? `${firstName} ${lastName}` : undefined;
      augmentedResult.organizationName = result[0].organizationName;
      return augmentedResult;
    });
  }

  async findByName(name: string): Promise<Result<ProtocolDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({ protocols: protocolColumns, users })
        .from(protocols)
        .innerJoin(users, eq(protocols.createdBy, users.id))
        .where(eq(protocols.name, name))
        .limit(1);

      if (result.length === 0) {
        return null;
      }

      const augmentedResult = result[0].protocols as unknown as ProtocolDto;
      augmentedResult.createdByName = result[0].users.name || undefined;
      return augmentedResult;
    });
  }

  async update(id: string, updateProtocolDto: UpdateProtocolDto): Promise<Result<ProtocolDto[]>> {
    return tryCatch(async () => {
      const results = await this.database
        .update(protocols)
        .set({
          ...updateProtocolDto,
        })
        .where(eq(protocols.id, id))
        .returning(protocolColumns);

      return results as unknown as ProtocolDto[];
    });
  }

  async delete(id: string): Promise<Result<ProtocolDto[]>> {
    return tryCatch(async () => {
      const results = await this.database.transaction(async (tx) => {
        await lockStaffedResource(tx, "protocol", id, "update");

        await deleteResourceGrants(tx, "protocol", id);

        return tx.delete(protocols).where(eq(protocols.id, id)).returning(protocolColumns);
      });

      return results as unknown as ProtocolDto[];
    });
  }
}
