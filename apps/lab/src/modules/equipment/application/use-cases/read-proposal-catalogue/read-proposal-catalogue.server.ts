import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import { readProposalConfiguration } from "../../../infrastructure/repositories/proposal-configuration.repository.server.ts";
import { requireProposalActor } from "../../services/proposal-authorization.server.ts";
export async function readProposalCatalogue(db: Database, actor: Actor) {
  await requireProposalActor(db, actor);
  const { types, consumables, projects, parameters } = await readProposalConfiguration(db);
  return { types, consumables, projects, parameters };
}
