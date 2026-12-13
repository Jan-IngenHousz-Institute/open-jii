import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import { executeWorkflow } from "../../../../equipment/application/services/register-workflow.server.ts";
import { findOpenDiscoveries } from "../../../infrastructure/repositories/discoveries.repository.server.ts";

export async function registerDiscoveries(db: Database, actor: Actor, ids: string[]) {
  const candidates = await findOpenDiscoveries(db, ids);
  if (candidates.length !== new Set(ids).size)
    throw new Error("One or more candidates changed; refresh the list");
  return executeWorkflow(db, actor, {
    action: "register",
    assets: candidates.map((unit) => ({
      typeKey: unit.kind,
      serialNumber: unit.canonicalId,
      notes: `Discovered in ${unit.catalog}`,
    })),
  });
}
