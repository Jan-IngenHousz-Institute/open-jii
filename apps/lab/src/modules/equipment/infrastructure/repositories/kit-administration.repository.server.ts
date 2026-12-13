import { createHash } from "node:crypto";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
export async function readKitAdministrationSnapshot(tx: Database | Transaction) {
  const [rules, parameters, consumables, types] = await Promise.all([
    tx.select().from(s.kitRules).orderBy(s.kitRules.order, s.kitRules.key),
    tx.select().from(s.kitParameters).orderBy(s.kitParameters.key),
    tx.select().from(s.consumables).orderBy(s.consumables.key),
    tx
      .select({
        id: s.assetTypes.id,
        key: s.assetTypes.key,
        name: s.assetTypes.name,
        kitRole: s.assetTypes.kitRole,
      })
      .from(s.assetTypes)
      .orderBy(s.assetTypes.key),
  ]);
  const data = {
    rules: rules.map((row) => ({
      ...row,
      updatedAt: row.updatedAt.toISOString(),
    })),
    parameters: parameters.map((row) => ({
      ...row,
      updatedAt: row.updatedAt.toISOString(),
    })),
    consumables,
    types,
  };
  return {
    ...data,
    revision: createHash("sha256").update(JSON.stringify(data)).digest("hex"),
  };
}
