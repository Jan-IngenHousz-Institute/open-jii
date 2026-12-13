import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { assertUsable } from "../../../core/rules/unit-status.ts";
import { findUnitByTag } from "../../../infrastructure/repositories/units.repository.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function reportFault(
  tx: Transaction,
  actor: Actor,
  command: Extract<Workflow, { action: "reportError" }>,
  run: WorkflowRun,
) {
  const { affected } = run;
  const asset = await findUnitByTag(tx, command.tag);
  assertUsable(asset);
  const [error] = await tx
    .insert(s.errors)
    .values({
      assetId: asset.id,
      openedBy: actor.id,
      source: "manual",
      code: command.code,
      message: command.message,
      severity: command.severity,
    })
    .returning();
  await writeEvent(tx, actor.id, "error_opened", asset.id, {
    errorId: error.id,
    code: command.code,
    message: command.message,
    severity: command.severity,
  });
  affected.push(asset.assetTag);
}
