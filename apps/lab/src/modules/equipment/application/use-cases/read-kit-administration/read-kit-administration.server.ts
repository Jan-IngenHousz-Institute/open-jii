import { sql } from "drizzle-orm";

import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import { readKitAdministrationSnapshot } from "../../../infrastructure/repositories/kit-administration.repository.server.ts";
import { requireKitRuleAdministrator } from "../../services/kit-rule-authorization.server.ts";
export async function readKitAdministration(db: Database, actor: Actor) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    await requireKitRuleAdministrator(tx, actor);
    return readKitAdministrationSnapshot(tx);
  });
}
