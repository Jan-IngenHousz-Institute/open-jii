import { eq } from "drizzle-orm";

import { domainTransaction } from "../../../../common/transaction.server.ts";
import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError, seedFailure } from "../../core/models/seed-error.ts";
import type { SeedAuthorization } from "./seed-authorization.server.ts";

interface SeedTransactionState {
  failed: boolean;
  commandActive: boolean;
}
const seedTransactions = new WeakMap<Transaction, SeedTransactionState>();
export function seedTransactionState(tx: Transaction) {
  const state = seedTransactions.get(tx);
  if (!state) throw new SeedError("Seed commands require seedWrite");
  return state;
}

export async function seedRead<T>(
  authorize: SeedAuthorization,
  work: (scope: SeedScope) => Promise<T>,
) {
  const scope = await authorize.read();
  try {
    return await work(scope);
  } catch (error) {
    seedFailure(error);
  }
}
export async function seedWrite<T>(
  db: Database,
  authorize: SeedAuthorization,
  work: (tx: Transaction, scope: SeedScope) => Promise<T>,
) {
  const prior = await authorize.read();
  try {
    return await domainTransaction(db, async (tx) => {
      // Recheck the gate after waiting for the domain/privacy lock. No scope is
      // saved across requests; an operator closing the pilot stops queued writes.
      const scope = await authorize.recheck(tx, prior);
      const [actor] = await tx.select().from(s.user).where(eq(s.user.id, scope.actorId));
      const [closed] = await tx
        .select()
        .from(s.accountClosures)
        .where(eq(s.accountClosures.userId, scope.actorId));
      if (
        !actor ||
        actor.banned ||
        (!scope.organizationGrant && actor.accessStatus !== "approved") ||
        closed
      )
        throw new SeedError("Seeds are unavailable");
      const state = { failed: false, commandActive: false };
      seedTransactions.set(tx, state);
      try {
        const result = await work(tx, scope);
        if (state.failed || state.commandActive)
          throw new SeedError("Seed command failed. Please retry.");
        return result;
      } finally {
        seedTransactions.delete(tx);
      }
    });
  } catch (error) {
    seedFailure(error);
  }
}
