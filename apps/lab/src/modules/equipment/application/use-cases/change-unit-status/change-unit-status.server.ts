import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { assertUsable } from "../../../core/rules/unit-status.ts";
import {
  findActiveCustody,
  findUnitByTag,
} from "../../../infrastructure/repositories/units.repository.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
import { statusFromCustody } from "../../services/unit-custody.server.ts";
export async function changeUnitStatus(
  tx: Transaction,
  actor: Actor,
  command: Extract<Workflow, { action: "retire" | "lost" | "found" }>,
  run: WorkflowRun,
) {
  const { affected, now } = run;
  const asset = await findUnitByTag(tx, command.tag);
  assertUsable(asset);
  if (command.action === "found" && asset.status !== "lost")
    throw new Error("Only lost assets can be found");
  if (command.action === "lost" && asset.status === "lost")
    throw new Error("Asset is already lost");
  if (command.action === "retire" && (await findActiveCustody(tx, asset)))
    throw new Error("Return the asset before retiring it");
  const status =
    command.action === "retire"
      ? "retired"
      : command.action === "lost"
        ? "lost"
        : asset.statusBeforeLost === "maintenance"
          ? "maintenance"
          : await statusFromCustody(tx, asset);
  await tx
    .update(s.assets)
    .set({
      status,
      statusBeforeLost: command.action === "lost" ? asset.status : null,
      retiredAt: command.action === "retire" ? now : null,
    })
    .where(eq(s.assets.id, asset.id));
  await writeEvent(tx, actor.id, "status_changed", asset.id, {
    from: asset.status,
    status,
    reason: command.reason,
    allocationId: (await findActiveCustody(tx, asset))?.id ?? null,
  });
  affected.push(asset.assetTag);
}
