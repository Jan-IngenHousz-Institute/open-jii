import { and, asc, desc, eq, experiments, ne, or, sql } from "@repo/database";
import type {
  DatabaseInstance,
  SQL,
  experimentDashboards,
  experimentVisualizations,
} from "@repo/database";

import {
  readingResourceCondition,
  resourceTierExpression,
} from "../../../common/utils/resource-access-scope";
import { rankedSearch, resourceColumns } from "../../../common/utils/search-listing";

export function searchableExperimentCondition(database: DatabaseInstance, userId: string): SQL {
  const related = readingResourceCondition(resourceColumns(database, "experiment", userId, true));
  if (!related) {
    throw new Error("Experiment search requires an access scope");
  }
  const access = or(eq(experiments.visibility, "public"), related);
  return sql`(${access} AND ${ne(experiments.status, "archived")})`;
}

export function experimentChildListing(
  database: DatabaseInstance,
  table: typeof experimentDashboards | typeof experimentVisualizations,
  { userId, search }: { userId: string; search: string },
) {
  const scope = searchableExperimentCondition(database, userId);
  const tier = resourceTierExpression(resourceColumns(database, "experiment", userId, true));
  const { match, score } = rankedSearch(table, search, tier);
  return database
    .select({
      id: table.id,
      name: table.name,
      description: table.description,
      score,
      parentId: sql<string>`${experiments.id}`.as("parent_id"),
      parentTitle: sql<string>`${experiments.name}`.as("parent_title"),
    })
    .from(table)
    .innerJoin(experiments, eq(experiments.id, table.experimentId))
    .where(and(scope, match))
    .orderBy(desc(score), asc(table.id));
}
