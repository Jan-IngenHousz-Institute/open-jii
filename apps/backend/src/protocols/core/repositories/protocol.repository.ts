import { Injectable, Inject } from "@nestjs/common";

import type { ProtocolFamily, ProtocolSort } from "@repo/api/domains/protocol/protocol.schema";
import {
  and,
  asc,
  deleteResourceGrants,
  desc,
  eq,
  inArray,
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
import type { DatabaseInstance, DbOrTx, SQL } from "@repo/database";

import {
  activityTotalsSource,
  activityTotalSql,
  sortsByActivity,
} from "../../../common/utils/activity-sort";
import { Result, success, tryCatch } from "../../../common/utils/fp-utils";
import { owningOrganizationNameSql } from "../../../common/utils/owning-organization";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import {
  accessibleResourceCondition,
  resourceRoleExpression,
} from "../../../common/utils/resource-access-scope";
import type { ResourceRoleName } from "../../../common/utils/resource-access-scope";
import { atRevision } from "../../../common/utils/row-revision";
import {
  listingOrder,
  listingScope,
  creatorOrTagMatch,
  rankedSearch,
  readPage,
  withCreatorName,
  resourceColumns,
} from "../../../common/utils/search-listing";
import type { CreatorFields, ListingFilter } from "../../../common/utils/search-listing";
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

function toProtocolRow<Row extends CreatorFields & { protocols: unknown }>(row: Row) {
  const { protocols: item, ...fields } = withCreatorName(row);
  return { ...(item as ProtocolDto), ...fields };
}

export interface ProtocolListFilter extends ListingFilter {
  families?: ProtocolFamily[];
  sort?: ProtocolSort;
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
    const accessScope = accessibleResourceCondition(
      resourceColumns(this.database, "macro", userId),
    );
    return sql<number>`(select count(*)::int from ${protocolMacros}
      inner join ${macros} on ${protocolMacros.macroId} = ${macros.id}
      where ${protocolMacros.protocolId} = ${protocols.id} and ${accessScope})`;
  }

  listing<T extends Record<string, SQL>>(
    filter: ProtocolListFilter,
    extra: T,
    activityTotals?: ReadonlyMap<string, number>,
  ) {
    const { scope, tier } = listingScope(this.database, "protocol", filter);
    const family = sql<string>`${protocols.family}::text`;
    const search = rankedSearch(protocols, filter.search, tier, (term) => [
      creatorOrTagMatch(term, family),
    ]);
    const where = and(
      scope,
      search.match,
      filter.families?.length ? inArray(protocols.family, filter.families) : undefined,
    );
    const orderBy = listingOrder(
      protocols.id,
      search,
      filter.sort,
      {
        name: protocols.name,
        family,
        macros: this.macroCountSql(filter.userId),
        updated: protocols.updatedAt,
        activity: activityTotalSql,
      },
      desc(tier),
      asc(protocols.sortOrder),
      asc(protocols.name),
    );
    const creator = eq(protocols.createdBy, profiles.userId);
    const base = this.database
      .select({
        protocols: protocolColumns,
        firstName: getAnonymizedFirstName(),
        lastName: getAnonymizedLastName(),
        score: search.score,
        ...extra,
      })
      .from(protocols)
      .innerJoin(profiles, creator)
      .where(where)
      .orderBy(...orderBy);
    const rows = sortsByActivity(filter.sort)
      ? base.leftJoin(
          activityTotalsSource(activityTotals ?? new Map()),
          sql`${protocols.id} = activity_totals.id`,
        )
      : base;
    return {
      rows,
      count: () =>
        this.database
          .select({ count: sql<number>`count(*)::int` })
          .from(protocols)
          .innerJoin(profiles, creator)
          .where(where),
    };
  }

  async findAll(
    filter: ProtocolListFilter = {},
    limit?: number,
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<ProtocolSearchRow[]>> {
    return tryCatch(async () => {
      const { rows } = this.listing(filter, {}, activityTotals);
      return (await (limit === undefined ? rows : rows.limit(limit))).map(toProtocolRow);
    });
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
    filter: ProtocolListFilter = {},
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<{ items: PaginatedProtocolRow[]; totalCount: number }>> {
    return tryCatch(async () => {
      const listing = this.listing(
        filter,
        { compatibleMacroCount: this.macroCountSql(filter.userId) },
        activityTotals,
      );
      const { items, totalCount } = await readPage(listing, page, pageSize);
      return { items: items.map(toProtocolRow), totalCount };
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

  // Keep the database representation for the write guard. Re-encoding parsed
  // JSON can round legacy integers and make an unchanged row look stale.
  async findForValidation(id: string) {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ family: protocols.family, codeText: sql<string>`${protocols.code}::text` })
        .from(protocols)
        .where(eq(protocols.id, id));
      const row = rows.at(0);
      return row ? { ...row, code: JSON.parse(row.codeText) as ProtocolDto["code"] } : null;
    });
  }

  async update(
    id: string,
    updateProtocolDto: UpdateProtocolDto,
    expected?: { family: typeof protocols.$inferSelect.family; codeText: string },
    db: DbOrTx = this.database,
  ): Promise<Result<ProtocolDto[]>> {
    const { expectedRevision: revision, ...changes } = updateProtocolDto;
    return tryCatch(async () => {
      const results = await db
        .update(protocols)
        .set({
          ...changes,
          code:
            updateProtocolDto.code === undefined ? sql`${protocols.code}` : updateProtocolDto.code,
        })
        .where(
          and(
            eq(protocols.id, id),
            atRevision(protocols.revision, revision),
            expected ? eq(protocols.family, expected.family) : undefined,
            expected ? sql`${protocols.code} = ${expected.codeText}::jsonb` : undefined,
          ),
        )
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
