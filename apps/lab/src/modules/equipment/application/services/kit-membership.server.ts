import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { Asset } from "../../core/models/unit.ts";
import { assertUsable, custodyStatusAt } from "../../core/rules/unit-status.ts";
import {
  findActiveCustody,
  findLocation,
  findUnitType,
} from "../../infrastructure/repositories/units.repository.server.ts";
import { requireOpenBorrower } from "./borrower.server.ts";
import { kitRequestAssignments } from "./proposal-kit.server.ts";
import { writeEvent } from "./register-events.server.ts";
import { assertAllocationWindow, deliveredRoots } from "./request-delivery.server.ts";
export async function changeKitMembership(
  tx: Transaction,
  actor: string,
  asset: Asset,
  parent: Asset | null,
) {
  const warnings: string[] = [];
  assertUsable(asset);
  const type = await findUnitType(tx, asset);
  if (type.kitRole !== "child")
    throw new Error("Only Ambits and tracked accessories can be attached or detached");
  if (parent) {
    assertUsable(parent);
    if ((await findUnitType(tx, parent)).kitRole !== "gateway" || parent.parentAssetId)
      throw new Error("Parent must be a gateway with no parent");
    if (asset.parentAssetId)
      throw new Error("Detach the unit from its current kit before attaching it elsewhere");
    if (
      !["available", "allocated", "deployed"].includes(asset.status) ||
      !["available", "allocated", "deployed"].includes(parent.status)
    )
      throw new Error("Restore the unit and parent before attaching them");
    const [childCustody, parentCustody] = await Promise.all([
      findActiveCustody(tx, asset),
      findActiveCustody(tx, parent),
    ]);
    if (
      childCustody &&
      (!parentCustody ||
        childCustody.personId !== parentCustody.personId ||
        childCustody.locationId !== parentCustody.locationId)
    )
      throw new Error("Return the unit before attaching across different active custodies");
    if (parentCustody) {
      const now = new Date();
      if (parentCustody.expectedEndAt && parentCustody.expectedEndAt <= now)
        throw new Error("Extend the overdue kit before attaching another unit");
      await requireOpenBorrower(tx, parentCustody.personId);
      await assertAllocationWindow(
        tx,
        asset,
        childCustody?.startsAt ?? now,
        parentCustody.expectedEndAt,
        childCustody?.id,
      );
      let requestId = childCustody ? childCustody.requestId : parentCustody.requestId;
      const needsAssignment = !childCustody || childCustody.requestId === null;
      if (needsAssignment && parentCustody.requestId) {
        const [request] = await tx
          .select()
          .from(s.requests)
          .where(eq(s.requests.id, parentCustody.requestId));
        if (!childCustody || request.proposalId) {
          const assignment = await kitRequestAssignments(tx, request, [asset], new Set(), now);
          requestId = assignment.get(asset.id)?.id ?? null;
        }
      }
      const values = {
        personId: parentCustody.personId,
        locationId: parentCustody.locationId,
        projectId: parentCustody.projectId,
        expectedEndAt: parentCustody.expectedEndAt,
        requestId,
      };
      const [custody] = childCustody
        ? await tx
            .update(s.allocations)
            .set(values)
            .where(eq(s.allocations.id, childCustody.id))
            .returning()
        : await tx
            .insert(s.allocations)
            .values({
              ...values,
              assetId: asset.id,
              startsAt: now,
              status: "active",
              createdBy: actor,
              purpose: parentCustody.purpose,
              notes: parentCustody.notes,
            })
            .returning();
      await tx
        .update(s.assets)
        .set({
          status: custodyStatusAt((await findLocation(tx, parentCustody.locationId)).kind),
        })
        .where(eq(s.assets.id, asset.id));
      let panelPolarityEventId: string | undefined;
      if (!childCustody && type.key === "solar_panel") {
        const message = `${asset.assetTag}: no connector polarity check recorded for this inherited checkout.`;
        const event = await writeEvent(tx, actor, "panel_polarity_unchecked", asset.id, {
          polarity: "unchecked",
          allocationId: custody.id,
          parentAssetId: parent.id,
          checkoutStartedAt: now.toISOString(),
          message,
        });
        panelPolarityEventId = event.id;
        warnings.push(message);
      }
      await writeEvent(tx, actor, childCustody ? "kit_custody_inherited" : "allocated", asset.id, {
        allocationId: custody.id,
        ...(panelPolarityEventId ? { panelPolarityEventId } : {}),
        parentAssetId: parent.id,
        personId: custody.personId,
        locationId: custody.locationId,
        requestId: custody.requestId,
        before: childCustody
          ? {
              projectId: childCustody.projectId,
              expectedEndAt: childCustody.expectedEndAt?.toISOString() ?? null,
              requestId: childCustody.requestId,
            }
          : null,
        expectedEndAt: custody.expectedEndAt?.toISOString() ?? null,
      });
      if (needsAssignment && requestId) {
        const [request] = await tx.select().from(s.requests).where(eq(s.requests.id, requestId));
        if (request.status === "approved") {
          const count = (await deliveredRoots(tx, request)).size;
          if (count >= request.quantity)
            await tx
              .update(s.requests)
              .set({ status: "fulfilled" })
              .where(eq(s.requests.id, request.id));
          await writeEvent(
            tx,
            actor,
            count >= request.quantity ? "request_fulfilled" : "request_partially_fulfilled",
            null,
            {
              requestId: request.id,
              delivered: count,
              remaining: Math.max(0, request.quantity - count),
            },
          );
        }
      }
    }
    await tx
      .update(s.assets)
      .set({ homeLocationId: parent.homeLocationId })
      .where(eq(s.assets.id, asset.id));
  }
  if (asset.parentAssetId === (parent?.id ?? null))
    throw new Error("Kit membership is already set");
  if (asset.parentAssetId)
    await writeEvent(tx, actor, "detached", asset.id, {
      parentAssetId: asset.parentAssetId,
    });
  await tx
    .update(s.assets)
    .set({ parentAssetId: parent?.id ?? null })
    .where(eq(s.assets.id, asset.id));
  if (parent)
    await writeEvent(tx, actor, "attached", asset.id, {
      parentTag: parent.assetTag,
    });
  return warnings;
}
