import { buildTsQuery, escapeLike } from "../../../../apps/backend/dist/common/utils/fts.js";
import {
  accessibleResourceCondition,
  resourceTierExpression,
} from "../../../../apps/backend/dist/common/utils/resource-access-scope.js";
import { searchableExperimentCondition } from "../../../../apps/backend/dist/experiments/core/repositories/experiment-search-scope.js";
import {
  and,
  db,
  eq,
  exists,
  isNotPersonalOrgSql,
  isNull,
  ne,
  or,
  sql,
  calibrationDefinitions,
  experimentDashboards,
  experiments,
  experimentVisualizations,
  iotDevices,
  macros,
  organizationMembers,
  organizations,
  profiles,
  protocols,
  workbooks,
} from "../../../../packages/database/dist/postgres/index.js";

export async function makeFlatIndex(userId) {
  const resourceBranch = (
    type,
    table,
    { meta = sql`NULL`, device = false, creatorAccess = false } = {},
  ) => {
    const params = {
      database: db,
      resourceType: type,
      resourceIdColumn: table.id,
      organizationIdColumn: table.organizationId,
      createdByColumn: table.createdBy,
      visibilityColumn: table.visibility,
      userId,
    };
    const access = accessibleResourceCondition(params);
    const allowed = device
      ? or(access, and(isNull(table.organizationId), eq(table.createdBy, userId)))
      : creatorAccess
        ? or(access, eq(table.createdBy, userId))
        : access;
    const visibility =
      type === "experiment" ? and(allowed, ne(experiments.status, "archived")) : allowed;
    const tier = creatorAccess ? sql`0` : resourceTierExpression(params);
    const title = device ? sql`COALESCE(${table.name}, ${iotDevices.serialNumber})` : table.name;
    const description = device
      ? sql`CASE WHEN ${table.name} IS NOT NULL THEN ${iotDevices.serialNumber} END`
      : table.description;
    const source =
      type === "protocol" || type === "macro" || type === "workbook"
        ? sql`${table} INNER JOIN ${profiles} ON ${table.createdBy} = ${profiles.userId}`
        : table;
    return sql`
      SELECT ${type}::text AS type, ${table.id} AS id, ${title} AS name,
        ${description} AS description, ${table.searchVector} AS search_vector, ${meta}::text AS meta,
        ${table.createdBy} AS created_by, ${table.organizationId} AS organization_id,
        ${table.visibility}::text AS visibility, NULL::uuid AS parent_id, NULL::text AS parent_title,
        ${device ? iotDevices.serialNumber : sql`NULL::text`} AS serial,
        ${visibility} AS visible, ${tier} AS tier
      FROM ${source}
    `;
  };

  const childBranch = (type, table) => sql`
    SELECT ${type}::text, ${table.id}, ${table.name}, ${table.description}, ${table.searchVector},
      NULL::text, ${experiments.createdBy}, ${experiments.organizationId}, ${experiments.visibility}::text,
      ${experiments.id}, ${experiments.name}, NULL::text,
      ${searchableExperimentCondition(db, userId)},
      ${resourceTierExpression({
        database: db,
        resourceType: "experiment",
        resourceIdColumn: experiments.id,
        organizationIdColumn: experiments.organizationId,
        createdByColumn: experiments.createdBy,
        userId,
      })}
    FROM ${table} JOIN ${experiments} ON ${experiments.id} = ${table.experimentId}
  `;
  const membership = and(
    eq(organizationMembers.userId, userId),
    eq(organizationMembers.organizationId, organizations.id),
  );
  const member = exists(db.select().from(organizationMembers).where(membership));
  const owner = exists(
    db
      .select()
      .from(organizationMembers)
      .where(
        and(
          membership,
          sql`EXISTS (SELECT 1 FROM unnest(string_to_array(${organizationMembers.role}, ',')) AS role_token WHERE trim(role_token) = 'owner')`,
        ),
      ),
  );
  const directory = sql`
    SELECT 'organization', ${organizations.id}, ${organizations.name}, ${organizations.description},
      ${organizations.searchVector}, ${organizations.type}::text,
      NULL::uuid, ${organizations.id}, ${organizations.visibility}::text, NULL::uuid, NULL::text, NULL::text,
      ${and(or(eq(organizations.visibility, "public"), member), isNotPersonalOrgSql())},
      CASE WHEN ${owner} THEN 3 WHEN ${member} THEN 1 ELSE 0 END
    FROM ${organizations}
  `;

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS ea_pool_search AS
    ${sql.join(
      [
        resourceBranch("experiment", experiments),
        resourceBranch("protocol", protocols, { meta: protocols.family }),
        resourceBranch("macro", macros, { meta: macros.language }),
        resourceBranch("workbook", workbooks),
        resourceBranch("calibration_definition", calibrationDefinitions, {
          meta: calibrationDefinitions.family,
          creatorAccess: true,
        }),
        resourceBranch("device", iotDevices, { meta: iotDevices.deviceType, device: true }),
        directory,
        childBranch("dashboard", experimentDashboards),
        childBranch("visualization", experimentVisualizations),
      ],
      sql` UNION ALL `,
    )}
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS ea_pool_search_gin
    ON ea_pool_search USING GIN (search_vector, name gin_trgm_ops, serial gin_trgm_ops)`);
  await db.execute(sql`ANALYZE ea_pool_search`);
  const [size] = await db.execute(sql`
    SELECT count(*)::int AS rows, count(*) FILTER (WHERE visible)::int AS visible_rows,
      pg_relation_size('ea_pool_search')::int AS heap_bytes,
      pg_indexes_size('ea_pool_search')::int AS index_bytes,
      pg_total_relation_size('ea_pool_search')::int AS total_bytes
    FROM ea_pool_search
  `);
  return size;
}

export function flatQuery(query, limit) {
  const tsquery = sql`to_tsquery('english', ${buildTsQuery(query)})`;
  const like = `%${escapeLike(query)}%`;
  return sql`
    SELECT type, id, name AS title, description AS subtitle, meta,
      CASE WHEN parent_id IS NOT NULL THEN
        json_build_object('type', 'experiment', 'id', parent_id, 'title', parent_title)
      END AS parent
    FROM ea_pool_search
    WHERE visible AND (search_vector @@ ${tsquery} OR name % ${query} OR name ILIKE ${like}
      OR serial ILIKE ${like})
    ORDER BY ts_rank(search_vector, ${tsquery})
      + 0.3 * greatest(similarity(name, ${query}), coalesce(similarity(serial, ${query}), 0))
      + 0.15 * tier DESC, id
    LIMIT ${limit}
  `;
}
