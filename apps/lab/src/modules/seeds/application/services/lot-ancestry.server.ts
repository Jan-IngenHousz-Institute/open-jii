import { sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
// The caller owns the domain lock. UNION bounds traversal even for invalid legacy cycles.
export async function assertSeedParentAcyclic(
  tx: Transaction,
  scope: SeedScope,
  childLotId: string,
  parentLotId: string | null,
) {
  if (parentLotId === null) return;
  if (parentLotId === childLotId) throw new SeedError("A lot cannot become its own ancestor");
  const found = await tx.execute(sql`WITH RECURSIVE ancestors(id) AS (
  SELECT parent_lot_id FROM seed_lot_parents WHERE organization_id=${scope.organizationId} AND collection_id=${scope.collectionId} AND child_lot_id=${parentLotId} AND parent_lot_id IS NOT NULL
  UNION
  SELECT p.parent_lot_id FROM seed_lot_parents p JOIN ancestors a ON p.child_lot_id=a.id WHERE p.organization_id=${scope.organizationId} AND p.collection_id=${scope.collectionId} AND p.parent_lot_id IS NOT NULL
 ) SELECT id FROM ancestors WHERE id=${childLotId} LIMIT 1`);
  if (found.length) throw new SeedError("A lot cannot become its own ancestor");
}
