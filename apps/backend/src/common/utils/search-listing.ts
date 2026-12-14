import type { Visibility } from "@repo/api/domains/visibility/visibility.schema";
import type { ResourceScope } from "@repo/api/shared/listing";
import {
  and,
  asc,
  calibrationDefinitions,
  desc,
  eq,
  experiments,
  ilike,
  inArray,
  iotDevices,
  isNull,
  macros,
  or,
  profiles,
  protocols,
  sql,
  workbooks,
} from "@repo/database";
import type { AnyColumn, DatabaseInstance, SQL, SQLWrapper } from "@repo/database";

import { escapeLike, ftsMatch, ftsRank, crossTableBonus, searchScore } from "./fts";
import {
  accessibleResourceCondition,
  relatedResourceCondition,
  resourceTierExpression,
} from "./resource-access-scope";

const resources = {
  experiment: experiments,
  protocol: protocols,
  macro: macros,
  workbook: workbooks,
  device: iotDevices,
  calibration_definition: calibrationDefinitions,
};

export function resourceColumns(
  database: DatabaseInstance,
  resourceType: keyof typeof resources,
  userId?: string,
  forSearch = false,
) {
  const table = resources[resourceType];
  return {
    database,
    resourceType,
    userId,
    forSearch,
    resourceIdColumn: table.id,
    organizationIdColumn: table.organizationId,
    createdByColumn: table.createdBy,
    visibilityColumn: table.visibility,
  };
}

export interface ListingFilter {
  userId?: string;
  search?: string;
  scope?: ResourceScope;
  visibilities?: Visibility[];
  organizationId?: string;
}

export function listingScope(
  database: DatabaseInstance,
  type: "experiment" | "protocol" | "macro" | "workbook",
  filter: ListingFilter,
) {
  const { userId, search, organizationId, scope, visibilities } = filter;
  const table = resources[type];
  const access = resourceColumns(
    database,
    type,
    userId,
    !!search && !(type === "workbook" && organizationId),
  );

  // Authorship narrows "mine" but never grants access after removal from an organization.
  const related =
    scope === "related"
      ? userId
        ? or(relatedResourceCondition(access), eq(table.createdBy, userId))
        : sql`false`
      : undefined;
  return {
    scope: and(
      accessibleResourceCondition(access),
      related,
      organizationId ? eq(table.organizationId, organizationId) : undefined,
      visibilities?.length ? inArray(table.visibility, visibilities) : undefined,
    ),
    tier: resourceTierExpression(access),
  };
}

// A name that would be anonymized on read must not be discoverable through search.
export function profileMatch(
  term: string,
  profile: Record<"firstName" | "lastName" | "activated" | "deletedAt", AnyColumn> = profiles,
) {
  const name = sql`(${profile.firstName} || ' ' || ${profile.lastName})`;
  return sql`(${profile.activated} = true and ${isNull(profile.deletedAt)} and ${ilike(name, `%${escapeLike(term)}%`)})`;
}

export interface CreatorFields {
  firstName: string | null;
  lastName: string | null;
}

/** Keep the same anonymized display name on full rows and pages. */
export function withCreatorName<Row extends CreatorFields>({ firstName, lastName, ...row }: Row) {
  return { ...row, createdByName: firstName && lastName ? `${firstName} ${lastName}` : undefined };
}

export function creatorOrTagMatch(term: string, tag: SQL) {
  return sql`(${profileMatch(term)} or ${ilike(tag, `%${escapeLike(term)}%`)})`;
}

// Each probe contributes once to both the match and the capped bonus, even when it
// combines several fields. A device's serial number is part of its base rank.
export function rankedSearch(
  table: { name: SQLWrapper; searchVector: SQLWrapper; serialNumber?: AnyColumn },
  term: string | undefined,
  tier?: SQL<number>,
  related?: (term: string) => SQL[],
) {
  if (!term) return { match: undefined, score: sql<number>`0::int`.as("score") };
  const { name, searchVector, serialNumber } = table;
  const probes = related?.(term) ?? [];
  const match = or(
    ftsMatch(searchVector, name, term),
    serialNumber ? ilike(serialNumber, `%${escapeLike(term)}%`) : undefined,
    ...probes,
  );
  const rank = ftsRank(searchVector, name, term, serialNumber);
  const relevance = probes.length ? sql<number>`(${rank} + ${crossTableBonus(...probes)})` : rank;
  return { match, score: (tier ? searchScore(relevance, tier) : relevance).as("score") };
}

export function listingOrder<Field extends string>(
  id: AnyColumn,
  search: { match: SQL | undefined; score: SQL.Aliased<number> },
  sort: readonly { field: Field; direction: "asc" | "desc" }[] | undefined,
  fields: Record<Field, SQLWrapper>,
  ...fallback: SQL[]
) {
  if (!sort?.length && search.match) return [desc(search.score), asc(id)];
  const explicit = sort?.map(
    ({ field, direction }) =>
      sql`${direction === "asc" ? asc(fields[field]) : desc(fields[field])} nulls last`,
  );
  return [...(explicit ?? []), ...fallback, asc(id)];
}

// Counting separately preserves the total when the requested page is empty.
export async function readPage<Row>(
  listing: {
    rows: { limit(size: number): { offset(skip: number): PromiseLike<Row[]> } };
    count: () => PromiseLike<{ count: number }[]>;
  },
  page: number,
  pageSize: number,
) {
  const [items, [{ count }]] = await Promise.all([
    listing.rows.limit(pageSize).offset((page - 1) * pageSize),
    listing.count(),
  ]);
  return { items, totalCount: count };
}
