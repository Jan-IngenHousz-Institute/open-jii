import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { findUnitByTag } from "../../../infrastructure/repositories/units.repository.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function addUnitNote(
  tx: Transaction,
  actor: Actor,
  command: Extract<Workflow, { action: "note" }>,
  run: WorkflowRun,
) {
  const { affected } = run;
  const asset = await findUnitByTag(tx, command.tag);
  await writeEvent(tx, actor.id, "note", asset.id, {
    notes: command.notes,
  });
  affected.push(asset.assetTag);
}
