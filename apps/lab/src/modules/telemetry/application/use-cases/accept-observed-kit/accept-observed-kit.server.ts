import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import { acceptObservedMembership } from "../../../../equipment/application/use-cases/accept-observed-kit/accept-observed-kit.server.ts";

export function acceptObservedKit(
  db: Database,
  actor: Actor,
  input: { tag: string; observedAt: string },
) {
  return acceptObservedMembership(db, actor, input.tag, input.observedAt);
}
