import { and, eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { custodyStatusAt } from "../../../core/rules/unit-status.ts";
import {
  findLocation,
  selectUnits,
} from "../../../infrastructure/repositories/units.repository.server.ts";
import { requireOpenBorrower } from "../../services/borrower.server.ts";
import { kitRequestAssignments } from "../../services/proposal-kit.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
import { assertAllocationWindow, deliveredRoots } from "../../services/request-delivery.server.ts";
import { checkPanelPolarity } from "./panel-polarity.server.ts";
export async function checkOutUnits(
  tx: Transaction,
  actor: Actor,
  command: Extract<Workflow, { action: "allocate" }>,
  run: WorkflowRun,
) {
  const { affected, now } = run;
  const selected = await selectUnits(
    tx,
    command.tags,
    command.includeChildren,
    command.excludeTags,
  );
  for (const asset of selected)
    if (asset.status !== "available")
      throw new Error(
        `${asset.assetTag} is ${asset.status}; return or restore it before allocating`,
      );
  const { units, eventIds: panelCheckIds } = await checkPanelPolarity(
    tx,
    actor,
    command,
    run,
    selected,
  );
  const selectedRoots = selected.filter((unit) => command.tags.includes(unit.assetTag));
  const roots = units.filter((unit) => command.tags.includes(unit.assetTag));
  const [reservation] = command.reservationId
    ? await tx.select().from(s.allocations).where(eq(s.allocations.id, command.reservationId))
    : [];
  if (
    command.reservationId &&
    (!reservation ||
      reservation.status !== "planned" ||
      selectedRoots.length !== 1 ||
      reservation.assetId !== selectedRoots[0].id)
  )
    throw new Error("The planned reservation changed; refresh before checking it out");
  const requestId = command.requestId ?? reservation?.requestId ?? null;
  const [request] = requestId
    ? await tx.select().from(s.requests).where(eq(s.requests.id, requestId))
    : [];
  let delivered = new Set<string>();
  if (requestId) {
    if (!request || request.status !== "approved")
      throw new Error("An approved request is required before fulfilment");
    if (!selectedRoots.length) throw new Error("Select at least one requested root");
    if (request.endsAt <= now) throw new Error("Request end must be after checkout");
    delivered = await deliveredRoots(tx, request);
    if (selectedRoots.some((unit) => unit.typeId !== request.typeId))
      throw new Error("Every selected root must match the requested instrument type");
    if (roots.some((unit) => delivered.has(unit.id)))
      throw new Error("A unit already delivered for this request cannot count twice");
    if (roots.length > request.quantity - delivered.size)
      throw new Error("Selected roots exceed the remaining requested quantity");
  }
  const assignments =
    request && units.length
      ? await kitRequestAssignments(tx, request, units, new Set(roots.map((unit) => unit.id)), now)
      : null;
  const personId = reservation?.personId ?? command.personId;
  await requireOpenBorrower(tx, personId);
  const projectId = reservation ? reservation.projectId : command.projectId;
  const place = await findLocation(tx, reservation?.locationId ?? command.locationId);
  if (
    request?.proposalId &&
    (personId !== request.requesterPersonId || place.id !== request.locationId)
  )
    throw new Error("Proposal units must be checked out to the approved borrower and site");
  const end = reservation
    ? reservation.expectedEndAt
    : request
      ? request.endsAt
      : command.expectedEndAt
        ? new Date(command.expectedEndAt)
        : null;
  if (end && end <= now) throw new Error("Expected return must be after checkout");
  for (const asset of units) {
    const [includedReservation] =
      request?.proposalId && !roots.some((root) => root.id === asset.id)
        ? await tx
            .select()
            .from(s.allocations)
            .where(
              and(
                eq(s.allocations.assetId, asset.id),
                eq(s.allocations.status, "planned"),
                eq(s.allocations.requestId, assignments?.get(asset.id)?.id ?? request.id),
              ),
            )
        : [];
    const converting =
      reservation?.assetId === asset.id ? reservation : (includedReservation ?? null);
    if (
      converting &&
      (converting.personId !== personId ||
        converting.locationId !== place.id ||
        converting.expectedEndAt?.getTime() !== end?.getTime())
    )
      throw new Error(
        "The included unit's reservation has different custody details; refresh before checkout",
      );
    await assertAllocationWindow(tx, asset, now, end, converting?.id);
    const values = {
      assetId: asset.id,
      personId,
      projectId,
      locationId: place.id,
      startsAt: now,
      expectedEndAt: end,
      status: "active" as const,
      requestId: assignments?.get(asset.id)?.id ?? requestId,
      createdBy: converting?.createdBy ?? actor.id,
      purpose: converting?.purpose ?? command.purpose,
      notes: converting?.notes ?? command.notes,
    };
    const [allocation] = converting
      ? await tx
          .update(s.allocations)
          .set(values)
          .where(eq(s.allocations.id, converting.id))
          .returning()
      : await tx.insert(s.allocations).values(values).returning();
    const status = custodyStatusAt(place.kind);
    await tx.update(s.assets).set({ status }).where(eq(s.assets.id, asset.id));
    await writeEvent(tx, actor.id, "allocated", asset.id, {
      allocationId: allocation.id,
      ...(panelCheckIds.has(asset.id)
        ? { panelPolarityEventId: panelCheckIds.get(asset.id) ?? null }
        : {}),
      personId,
      requestId: allocation.requestId,
      convertedReservation: converting !== null,
      locationId: place.id,
      expectedEndAt: end?.toISOString() ?? null,
      status,
    });
    affected.push(asset.assetTag);
  }
  if (assignments)
    for (const assigned of new Map(
      [...assignments.values()].map((row) => [row.id, row]),
    ).values()) {
      const count = (await deliveredRoots(tx, assigned)).size;
      if (count === assigned.quantity) {
        await tx
          .update(s.requests)
          .set({ status: "fulfilled" })
          .where(eq(s.requests.id, assigned.id));
        if (assigned.id === request?.id)
          run.fulfilledRequest = { id: assigned.id, quantity: count };
      }
      await writeEvent(
        tx,
        actor.id,
        count === assigned.quantity ? "request_fulfilled" : "request_partially_fulfilled",
        null,
        {
          requestId: assigned.id,
          delivered: count,
          remaining: assigned.quantity - count,
          tags: units
            .filter(
              (unit) =>
                assignments.get(unit.id)?.id === assigned.id && unit.typeId === assigned.typeId,
            )
            .map((unit) => unit.assetTag),
        },
      );
    }
}
