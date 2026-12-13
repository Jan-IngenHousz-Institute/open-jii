import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { KitRule } from "../../core/models/kit-rule.ts";
import { kitParametersSchema, kitRuleSetSchema } from "../../core/models/kit-rule.ts";
export async function readProposalConfiguration(tx: Database | Transaction) {
  const [parameters, rows, types, consumables, projects] = await Promise.all([
    tx.select().from(s.kitParameters),
    tx.select().from(s.kitRules).orderBy(s.kitRules.order, s.kitRules.key),
    tx
      .select({
        id: s.assetTypes.id,
        key: s.assetTypes.key,
        name: s.assetTypes.name,
      })
      .from(s.assetTypes)
      .orderBy(s.assetTypes.name),
    tx
      .select()
      .from(s.consumables)
      .where(eq(s.consumables.active, true))
      .orderBy(s.consumables.name),
    tx
      .select({ id: s.projects.id, name: s.projects.name })
      .from(s.projects)
      .orderBy(s.projects.name),
  ]);
  const params = kitParametersSchema.safeParse(
    Object.fromEntries(parameters.map((row) => [row.key, row.value])),
  );
  // Inactive unmapped rows describe an admin task; they are not executable rules.
  const rules: KitRule[] = kitRuleSetSchema.parse(
    rows
      .filter((row) => row.active && row.unmappedTypeKey === null)
      .map((row) => ({
        ...row,
        itemKey: row.assetTypeKey ?? row.consumableKey,
      })),
  );
  return {
    parameters: params.success ? params.data : null,
    rules,
    types,
    consumables,
    projects,
    unmapped: rows.filter((row) => row.unmappedTypeKey !== null).map((row) => row.key),
  };
}
