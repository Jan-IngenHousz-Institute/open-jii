import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";

export function registrationOwnerFields(scope: SeedScope) {
  return {
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: scope.actorId,
  };
}
export async function priorCommand(
  tx: Transaction,
  scope: SeedScope,
  requestId: string,
  kind: string,
  hash: string,
) {
  const [prior] = await tx
    .select()
    .from(s.seedCommands)
    .where(seedWhere(scope, s.seedCommands, eq(s.seedCommands.requestId, requestId)));
  if (!prior) return null;
  if (prior.kind !== kind || prior.payloadHash !== hash)
    throw new SeedError("This request was already used with different details");
  return prior.result;
}
