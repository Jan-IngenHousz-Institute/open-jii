import { eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";
import { requireSeedManager } from "./seed-authorization.server.ts";
import type { SeedAuthorization } from "./seed-authorization.server.ts";
import { seedWrite } from "./seed-store.server.ts";

export const observationOwnerFields = (scope: SeedScope) => ({
  organizationId: scope.organizationId,
  collectionId: scope.collectionId,
  actorId: scope.actorId,
});

export async function runObservationCommand(
  db: Database,
  authorize: SeedAuthorization,
  requestId: string,
  kind: string,
  input: unknown,
  work: (tx: Transaction, scope: SeedScope) => Promise<{ id: string }>,
  options: { managerOnly?: boolean } = {},
) {
  const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  return seedWrite(db, authorize, async (tx, scope) => {
    if (options.managerOnly) await requireSeedManager(tx, scope);
    const [receipt] = await tx
      .select()
      .from(s.seedCommands)
      .where(seedWhere(scope, s.seedCommands, eq(s.seedCommands.requestId, requestId)));
    if (receipt) {
      if (receipt.kind !== kind || receipt.payloadHash !== hash)
        throw new SeedError("This request id was already used for different input");
      return z.strictObject({ id: z.uuid() }).parse(receipt.result);
    }
    const result = await work(tx, scope);
    await tx.insert(s.seedCommands).values({
      ...observationOwnerFields(scope),
      requestId,
      kind,
      payloadHash: hash,
      result,
    });
    return result;
  });
}
