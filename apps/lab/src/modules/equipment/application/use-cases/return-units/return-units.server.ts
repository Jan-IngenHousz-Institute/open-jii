import { and, eq, inArray } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import { isAdministrator } from "../../../../identity/core/rules/auth-policy.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { assertUsable } from "../../../core/rules/unit-status.ts";
import {
  findActiveCustody,
  findLocation,
  selectUnits,
} from "../../../infrastructure/repositories/units.repository.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function returnUnits(
  tx: Transaction,
  actor: Actor,
  command: Extract<Workflow, { action: "return" }>,
  run: WorkflowRun,
) {
  const { affected, now } = run;
  const linked = await tx
    .select({ proposalId: s.requests.proposalId })
    .from(s.allocations)
    .innerJoin(s.assets, eq(s.assets.id, s.allocations.assetId))
    .innerJoin(s.requests, eq(s.requests.id, s.allocations.requestId))
    .where(
      and(
        inArray(
          s.assets.assetTag,
          (await selectUnits(tx, command.tags, command.includeChildren, command.excludeTags)).map(
            (unit) => unit.assetTag,
          ),
        ),
        eq(s.allocations.status, "active"),
      ),
    );
  if (linked.some((row) => row.proposalId)) {
    const [current] = await tx.select().from(s.user).where(eq(s.user.id, actor.id));
    if (
      !isAdministrator(actor.role) ||
      !isAdministrator(current?.role) ||
      !current ||
      current.accessStatus !== "approved" ||
      current.banned
    )
      throw new Error("The equipment team records proposal returns");
  }
  if (command.condition === "damaged" && !command.errorMessage.trim() && !command.notes.trim())
    throw new Error("Describe the damage before recording the return");
  const units = await selectUnits(tx, command.tags, command.includeChildren, command.excludeTags);
  if (command.locationId) await findLocation(tx, command.locationId);
  for (const asset of units) {
    const allocation = await findActiveCustody(tx, asset);
    if ((!allocation || asset.status === "lost") && !command.tags.includes(asset.assetTag))
      continue;
    if (asset.status === "lost")
      throw new Error(`${asset.assetTag} is lost; mark it found before recording its return`);
    assertUsable(asset);
    if (!allocation) throw new Error(`${asset.assetTag} has no active allocation`);
    await tx
      .update(s.allocations)
      .set({ endedAt: now, status: "ended" })
      .where(eq(s.allocations.id, allocation.id));
    await tx
      .update(s.assets)
      .set({
        status: command.condition !== "good" ? "maintenance" : "available",
        previousStatus: command.condition !== "good" ? "available" : null,
        homeLocationId: command.locationId ?? asset.homeLocationId,
        statusBeforeLost: null,
      })
      .where(eq(s.assets.id, asset.id));
    await writeEvent(tx, actor.id, "returned", asset.id, {
      allocationId: allocation.id,
      locationId: command.locationId ?? asset.homeLocationId,
      condition: command.condition,
      notes: command.notes,
    });
    if (command.errorMessage || command.condition === "damaged") {
      const [error] = await tx
        .insert(s.errors)
        .values({
          assetId: asset.id,
          openedBy: actor.id,
          source: "manual",
          code: "return.condition",
          message: command.errorMessage || command.notes,
          severity: "warning",
        })
        .returning();
      await writeEvent(tx, actor.id, "error_opened", asset.id, {
        errorId: error.id,
        message: command.errorMessage || command.notes,
      });
    }
    affected.push(asset.assetTag);
  }
}
