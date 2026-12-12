import { Injectable, Inject } from "@nestjs/common";

import type { MacroLanguage, MacroSort } from "@repo/api/domains/macro/macro.schema";
import {
  and,
  asc,
  deleteResourceGrants,
  desc,
  eq,
  inArray,
  macros,
  protocols,
  profiles,
  protocolMacros,
  resourceVisits,
  sql,
  getTableColumns,
  ensurePersonalOrganization,
} from "@repo/database";
import type { DatabaseInstance, SQL } from "@repo/database";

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
import {
  listingOrder,
  listingScope,
  creatorOrTagMatch,
  rankedSearch,
  readPage,
  resourceColumns,
} from "../../../common/utils/search-listing";
import type { ListingFilter } from "../../../common/utils/search-listing";
import { lockStaffedResource, seedCreatorControl } from "../../../sharing/core/resource-staffing";
import {
  CreateMacroDto,
  UpdateMacroDto,
  MacroDto,
  MacroScript,
  generateHashedFilename,
} from "../models/macro.model";
import { CACHE_PORT, CachePort } from "../ports/cache.port";

export interface MacroFilter extends ListingFilter {
  languages?: MacroLanguage[];
  sort?: MacroSort;
}

// All macro columns except the internal full-text `search_vector` (never returned to clients).
const { searchVector: _macroSearchVector, ...macroColumns } = getTableColumns(macros);

/** A listing row plus its relevance score, which global search merges on across types. */
export type MacroSearchRow = MacroDto & { score: number };

export type PaginatedMacroRow = MacroSearchRow & { compatibleProtocolCount: number };

export type RecentlyOpenedMacroRow = Pick<
  typeof macros.$inferSelect,
  "id" | "name" | "language"
> & {
  openedAt: Date;
  callerRole: ResourceRoleName | null;
};

function toMacroRow({
  macros,
  firstName,
  lastName,
  score,
}: {
  macros: MacroDto;
  firstName: string | null;
  lastName: string | null;
  score: number;
}): MacroSearchRow {
  return {
    ...macros,
    score,
    createdByName: firstName && lastName ? `${firstName} ${lastName}` : undefined,
  };
}

@Injectable()
export class MacroRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
    @Inject(CACHE_PORT) private readonly cachePort: CachePort,
  ) {}

  async create(
    data: CreateMacroDto,
    userId: string,
    targetOrganizationId?: string | null,
  ): Promise<Result<MacroDto[]>> {
    return tryCatch(async () => {
      // Generate UUID for the macro to create a consistent hashed filename
      const macroId = crypto.randomUUID();

      // Own the macro with the requested target org (fallback: the creator's personal org).
      const organizationId =
        targetOrganizationId ?? (await ensurePersonalOrganization(this.database, { id: userId }));

      return this.database.transaction(async (tx) => {
        const results = await tx
          .insert(macros)
          .values({
            ...data,
            id: macroId,
            filename: generateHashedFilename(macroId),
            createdBy: userId,
            organizationId,
          })
          .returning(macroColumns);

        await seedCreatorControl(tx, "macro", macroId, organizationId, userId);

        return results;
      });
    });
  }

  private protocolCountSql(userId?: string) {
    const accessScope = accessibleResourceCondition(
      resourceColumns(this.database, "protocol", userId),
    );
    return sql<number>`(select count(*)::int from ${protocolMacros}
      inner join ${protocols} on ${protocolMacros.protocolId} = ${protocols.id}
      where ${protocolMacros.macroId} = ${macros.id} and ${accessScope})`;
  }

  listing<T extends Record<string, SQL>>(
    filter: MacroFilter,
    extra: T,
    activityTotals?: ReadonlyMap<string, number>,
  ) {
    const { scope, tier } = listingScope(this.database, "macro", filter);
    const language = sql<string>`${macros.language}::text`;
    const search = rankedSearch(macros, filter.search, tier, (term) => [
      creatorOrTagMatch(term, language),
    ]);
    const where = and(
      scope,
      search.match,
      filter.languages?.length ? inArray(macros.language, filter.languages) : undefined,
    );
    const orderBy = listingOrder(
      macros.id,
      search,
      filter.sort,
      {
        name: macros.name,
        language,
        protocols: this.protocolCountSql(filter.userId),
        updated: macros.updatedAt,
        activity: activityTotalSql,
      },
      desc(tier),
      asc(macros.sortOrder),
      asc(macros.name),
    );
    const creator = eq(macros.createdBy, profiles.userId);
    const base = this.database
      .select({
        macros: macroColumns,
        firstName: getAnonymizedFirstName(),
        lastName: getAnonymizedLastName(),
        score: search.score,
        ...extra,
      })
      .from(macros)
      .innerJoin(profiles, creator)
      .where(where)
      .orderBy(...orderBy);
    const rows = sortsByActivity(filter.sort)
      ? base.leftJoin(
          activityTotalsSource(activityTotals ?? new Map()),
          sql`${macros.id} = activity_totals.id`,
        )
      : base;
    return {
      rows,
      count: () =>
        this.database
          .select({ count: sql<number>`count(*)::int` })
          .from(macros)
          .innerJoin(profiles, creator)
          .where(where),
    };
  }

  async findAll(
    filter?: MacroFilter,
    limit?: number,
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<MacroSearchRow[]>> {
    return tryCatch(async () => {
      const { rows } = this.listing(filter ?? {}, {}, activityTotals);
      return (await (limit === undefined ? rows : rows.limit(limit))).map(toMacroRow);
    });
  }

  /**
   * The caller's visited macros, most recently opened first. The listing's access
   * condition applies, so a visit the caller can no longer open never comes back.
   */
  async findRecentlyOpened(
    userId: string,
    limit: number,
  ): Promise<Result<RecentlyOpenedMacroRow[]>> {
    return tryCatch(() => {
      const callerRole = resourceRoleExpression({
        database: this.database,
        resourceType: "macro",
        resourceIdColumn: macros.id,
        organizationIdColumn: macros.organizationId,
        userId,
      });

      return this.database
        .select({
          id: macros.id,
          name: macros.name,
          language: macros.language,
          openedAt: resourceVisits.visitedAt,
          callerRole,
        })
        .from(macros)
        .innerJoin(
          resourceVisits,
          and(
            eq(resourceVisits.userId, userId),
            eq(resourceVisits.resourceType, "macro"),
            eq(resourceVisits.resourceId, macros.id),
          ),
        )
        .where(
          accessibleResourceCondition({
            database: this.database,
            resourceType: "macro",
            resourceIdColumn: macros.id,
            organizationIdColumn: macros.organizationId,
            visibilityColumn: macros.visibility,
            userId,
          }),
        )
        .orderBy(desc(resourceVisits.visitedAt), asc(macros.id))
        .limit(limit);
    });
  }

  /** One page plus the total, counted separately so an out-of-range page still reports it. */
  async findPage(
    page: number,
    pageSize: number,
    filter?: MacroFilter,
    activityTotals?: ReadonlyMap<string, number>,
  ): Promise<Result<{ items: PaginatedMacroRow[]; totalCount: number }>> {
    return tryCatch(async () => {
      const listing = this.listing(
        filter ?? {},
        { compatibleProtocolCount: this.protocolCountSql(filter?.userId) },
        activityTotals,
      );
      const { items, totalCount } = await readPage(listing, page, pageSize);
      return {
        items: items.map((item) => ({
          ...toMacroRow(item),
          compatibleProtocolCount: item.compatibleProtocolCount,
        })),
        totalCount,
      };
    });
  }

  async findById(id: string): Promise<Result<MacroDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({
          macros: macroColumns,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
          organizationName: owningOrganizationNameSql("macros"),
        })
        .from(macros)
        .innerJoin(profiles, eq(macros.createdBy, profiles.userId))
        .where(eq(macros.id, id))
        .limit(1);

      if (result.length === 0) {
        return null;
      }

      const augmentedResult = result[0].macros as MacroDto;
      const firstName = result[0].firstName;
      const lastName = result[0].lastName;
      augmentedResult.createdByName =
        firstName && lastName ? `${firstName} ${lastName}` : undefined;
      augmentedResult.organizationName = result[0].organizationName;
      return augmentedResult;
    });
  }

  async findByName(name: string): Promise<Result<MacroDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({
          macros: macroColumns,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
        })
        .from(macros)
        .innerJoin(profiles, eq(macros.createdBy, profiles.userId))
        .where(eq(macros.name, name))
        .limit(1);

      if (result.length === 0) {
        return null;
      }

      const augmentedResult = result[0].macros as MacroDto;
      const firstName = result[0].firstName;
      const lastName = result[0].lastName;
      augmentedResult.createdByName =
        firstName && lastName ? `${firstName} ${lastName}` : undefined;
      return augmentedResult;
    });
  }

  /**
   * Find a single macro script by ID with read-through caching.
   * Lean projection — only fetches columns needed for Lambda execution.
   */
  async findScriptById(id: string): Promise<Result<MacroScript | null>> {
    return tryCatch(() =>
      this.cachePort.tryCache<MacroScript>(id, async () => {
        const rows = await this.database
          .select({
            id: macros.id,
            name: macros.name,
            language: macros.language,
            code: macros.code,
          })
          .from(macros)
          .where(eq(macros.id, id))
          .limit(1);

        return rows.length > 0 ? rows[0] : null;
      }),
    );
  }

  async update(id: string, data: UpdateMacroDto): Promise<Result<MacroDto[]>> {
    return tryCatch(async () => {
      // The filename is based on the macro ID hash and should not change during updates
      const results = await this.database
        .update(macros)
        .set({
          ...data,
        })
        .where(eq(macros.id, id))
        .returning(macroColumns);

      // Best-effort cache invalidation — must not mask a successful write
      void this.cachePort.invalidate(id).catch(() => {
        // noop
      });

      return results;
    });
  }

  async delete(id: string): Promise<Result<MacroDto[]>> {
    return tryCatch(async () => {
      const results = await this.database.transaction(async (tx) => {
        await lockStaffedResource(tx, "macro", id, "update");

        await deleteResourceGrants(tx, "macro", id);

        return tx.delete(macros).where(eq(macros.id, id)).returning(macroColumns);
      });

      // Best-effort cache invalidation — must not mask a successful write.
      // Outside the transaction: only invalidate once the delete is committed.
      void this.cachePort.invalidate(id).catch(() => {
        // noop — best-effort
      });

      return results;
    });
  }

  /**
   * Find multiple macros by their IDs.
   * Returns a map keyed by macro UUID -> { name, filename }.
   */
  async findNamesByIds(
    ids: string[],
  ): Promise<Result<Map<string, { name: string; filename: string }>>> {
    if (ids.length === 0) {
      return success(new Map());
    }

    return tryCatch(async () => {
      const results = await this.database
        .select({
          id: macros.id,
          name: macros.name,
          filename: macros.filename,
        })
        .from(macros)
        .where(inArray(macros.id, ids));

      const map = new Map<string, { name: string; filename: string }>();
      for (const row of results) {
        map.set(row.id, { name: row.name, filename: row.filename });
      }
      return map;
    });
  }

  /**
   * Find macro scripts by IDs with read-through caching.
   * Lean projection — only fetches columns needed for Lambda execution.
   */
  async findScriptsByIds(ids: string[]): Promise<Result<Map<string, MacroScript>>> {
    if (ids.length === 0) {
      return success(new Map());
    }

    return tryCatch(() =>
      this.cachePort.tryCacheMany<MacroScript>(ids, async (missedIds) => {
        const rows = await this.database
          .select({
            id: macros.id,
            name: macros.name,
            language: macros.language,
            code: macros.code,
          })
          .from(macros)
          .where(inArray(macros.id, missedIds));

        return new Map(rows.map((r) => [r.id, r]));
      }),
    );
  }

  /**
   * Invalidate cache for a macro by ID.
   */
  async invalidateCache(id: string): Promise<void> {
    await this.cachePort.invalidate(id);
  }
}
