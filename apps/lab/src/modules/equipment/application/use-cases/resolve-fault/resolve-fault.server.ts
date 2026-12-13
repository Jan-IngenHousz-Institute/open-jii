import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function resolveFault(
  tx: Transaction,
  actor: Actor,
  command: Extract<Workflow, { action: "resolveError" }>,
  run: WorkflowRun,
) {
  const { now } = run;
  const [error] = await tx.select().from(s.errors).where(eq(s.errors.id, command.errorId));
  if (!error || error.resolvedAt) throw new Error("Open error was not found");
  await tx
    .update(s.errors)
    .set({
      resolvedAt: now,
      resolvedBy: actor.id,
      resolution: command.resolution,
    })
    .where(eq(s.errors.id, error.id));
  await writeEvent(tx, actor.id, "error_resolved", error.assetId, {
    errorId: error.id,
    resolution: command.resolution,
  });
}
