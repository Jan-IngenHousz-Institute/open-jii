import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { RequestCommandData } from "../../../core/models/request.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function cancelReservation(
  tx: Transaction,
  actor: Actor,
  command: Extract<RequestCommandData, { action: "cancelReservation" }>,
) {
  const [reservation] = await tx
    .select()
    .from(s.allocations)
    .where(eq(s.allocations.id, command.id));
  if (!reservation || reservation.status !== "planned")
    throw new Error("Only a planned reservation can be cancelled");
  await tx
    .update(s.allocations)
    .set({ status: "cancelled" })
    .where(eq(s.allocations.id, reservation.id));
  await writeEvent(tx, actor.id, "reservation_cancelled", reservation.assetId, {
    reservationId: reservation.id,
  });
  return { id: reservation.id };
}
