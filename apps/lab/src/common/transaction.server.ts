import { sql } from "drizzle-orm";

import type { Database } from "../db/client.server.ts";

export interface Actor {
  id: string;
  role?: string | null;
}
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export function domainTransaction<T>(db: Database, work: (tx: Transaction) => Promise<T>) {
  return db.transaction(async (tx) => {
    // v1 has ~20 operators. Serialize domain writes to make kit membership/custody snapshots coherent.
    await tx.execute(sql`select pg_advisory_xact_lock(742013)`);
    return work(tx);
  });
}
