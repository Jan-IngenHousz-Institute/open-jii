import { eq, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";

import type { Transaction } from "../../../../common/transaction.server.ts";
import { seedCounters, seedGenotypes, seedLots, seedPackets } from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { seedWhere } from "./seed-scope.server.ts";
// Trusted caller constants only. Call inside seedWrite (or its command apply),
// never command planning: advancing the counter is a transactional write.
export async function allocateSeedCode(
  tx: Transaction,
  scope: SeedScope,
  options: {
    kind: string;
    prefix: string;
    exists: (candidate: string) => Promise<boolean>;
  },
) {
  for (let attempt = 0; attempt < 10000; attempt++) {
    const [counter] = await tx
      .insert(seedCounters)
      .values({
        organizationId: scope.organizationId,
        collectionId: scope.collectionId,
        kind: options.kind,
        nextValue: 2,
      })
      .onConflictDoUpdate({
        target: [seedCounters.organizationId, seedCounters.collectionId, seedCounters.kind],
        set: { nextValue: sql`${seedCounters.nextValue}+1` },
      })
      .returning();
    const candidate = `${options.prefix}-${String(counter.nextValue - 1).padStart(6, "0")}`;
    if (!(await options.exists(candidate))) return candidate;
  }
  throw new SeedError("The code counter needs reconciliation before registration can continue");
}

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function newSeedLabelCode() {
  return `S${[...randomBytes(8)].map((byte) => crockford[byte & 31]).join("")}`;
}
export async function allocateSeedRecordCode(
  tx: Transaction,
  scope: SeedScope,
  kind: "genotype" | "lot" | "packet",
) {
  const table = kind === "genotype" ? seedGenotypes : kind === "lot" ? seedLots : seedPackets;
  return allocateSeedCode(tx, scope, {
    kind,
    prefix: kind === "genotype" ? "G" : kind === "lot" ? "L" : "P",
    exists: async (candidate) =>
      (
        await tx
          .select({ id: table.id })
          .from(table)
          .where(seedWhere(scope, table, eq(table.code, candidate)))
          .limit(1)
      ).length > 0,
  });
}
