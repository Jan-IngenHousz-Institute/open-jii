import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { assertUsable } from "../../../core/rules/unit-status.ts";
import { findUnitByTag } from "../../../infrastructure/repositories/units.repository.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
import { statusFromCustody } from "../../services/unit-custody.server.ts";
export async function setUnitMaintenance(
  tx: Transaction,
  actor: Actor,
  command: Extract<Workflow, { action: "maintenance" }>,
  run: WorkflowRun,
) {
  const { affected } = run;
  const asset = await findUnitByTag(tx, command.tag);
  assertUsable(asset);
  if (command.mode === "in") {
    if (asset.status === "maintenance" || asset.status === "lost")
      throw new Error("Restore the asset before entering maintenance");
    await tx
      .update(s.assets)
      .set({ previousStatus: asset.status, status: "maintenance" })
      .where(eq(s.assets.id, asset.id));
  } else {
    if (asset.status !== "maintenance") throw new Error("Asset is not in maintenance");
    const status =
      asset.previousStatus === "allocated" || asset.previousStatus === "deployed"
        ? await statusFromCustody(tx, asset)
        : (asset.previousStatus ?? (await statusFromCustody(tx, asset)));
    await tx
      .update(s.assets)
      .set({ status, previousStatus: null })
      .where(eq(s.assets.id, asset.id));
  }
  await writeEvent(tx, actor.id, "status_changed", asset.id, {
    from: asset.status,
    action: command.mode === "in" ? "maintenance_in" : "maintenance_out",
    reason: command.reason,
  });
  affected.push(asset.assetTag);
}
