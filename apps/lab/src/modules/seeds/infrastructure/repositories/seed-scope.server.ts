import { and, eq } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import type { SeedScope } from "../../core/models/seed-access.ts";

export function seedWhere(
  scope: SeedScope,
  table: { organizationId: AnyPgColumn; collectionId: AnyPgColumn },
  condition?: SQL,
) {
  return and(
    eq(table.organizationId, scope.organizationId),
    eq(table.collectionId, scope.collectionId),
    condition,
  );
}
