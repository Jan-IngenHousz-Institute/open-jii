import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { observationNumericFilter } from "../../core/models/observation.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { observationCompatibilityKey } from "../../core/rules/observation-compatibility.ts";

/** The latest effective fact is selected before compatibility or range checks. */
export function currentObservationRows(scope: SeedScope) {
  return sql`select distinct on (o.lot_id,o.type_id) o.id as observation_id,o.lot_id,o.type_id,o.definition_version_id,to_char(o.observed_date,'YYYY-MM-DD') as observed_date,o.numeric_value,v.value_kind,v.unit
 from seed_observations o join seed_observation_type_versions v on v.organization_id=o.organization_id and v.collection_id=o.collection_id and v.id=o.definition_version_id
 where o.organization_id=${scope.organizationId} and o.collection_id=${scope.collectionId} and o.lot_id is not null
 and not exists (select 1 from seed_observations c where c.organization_id=o.organization_id and c.collection_id=o.collection_id and c.corrects_id=o.id)
 order by o.lot_id,o.type_id,o.observed_date desc,o.sequence desc`;
}

export function currentObservationPredicate(
  scope: SeedScope,
  input: z.input<typeof observationNumericFilter>,
  lotColumn: AnyPgColumn = s.seedLots.id,
) {
  const filter = observationNumericFilter.parse(input);
  let compatibility: { valueKind: string; unit: string | null };
  try {
    const [valueKind, unit] = z
      .tuple([z.enum(["number", "germination"]), z.string().max(40).nullable()])
      .parse(JSON.parse(filter.compatibilityKey));
    compatibility = { valueKind, unit };
    if (observationCompatibilityKey({ valueKind, unit }) !== filter.compatibilityKey)
      throw new Error();
  } catch {
    throw new SeedError("Choose a numeric observation type and its unit");
  }
  return sql`exists (select 1 from (${currentObservationRows(scope)}) current_observation where current_observation.lot_id=${lotColumn} and current_observation.type_id=${filter.typeId} and current_observation.value_kind=${compatibility.valueKind} and current_observation.unit is not distinct from ${compatibility.unit} and current_observation.numeric_value is not null ${filter.min !== undefined ? sql`and current_observation.numeric_value>=${filter.min}::numeric` : sql``} ${filter.max !== undefined ? sql`and current_observation.numeric_value<=${filter.max}::numeric` : sql``})`;
}

export async function currentNumericObservations(db: Database, scope: SeedScope) {
  const rows = await db.execute<{
    observation_id: string;
    lot_id: string;
    type_id: string;
    definition_version_id: string;
    observed_date: string;
    numeric_value: string;
    value_kind: "number" | "germination";
    unit: string | null;
  }>(
    sql`select * from (${currentObservationRows(scope)}) current_observation where numeric_value is not null`,
  );
  return rows.map((row) => ({
    observationId: row.observation_id,
    lotId: row.lot_id,
    typeId: row.type_id,
    definitionVersionId: row.definition_version_id,
    observedDate: row.observed_date,
    numericValue: row.numeric_value,
    unit: row.unit,
    compatibilityKey: observationCompatibilityKey({
      valueKind: row.value_kind,
      unit: row.unit,
    }),
  }));
}
