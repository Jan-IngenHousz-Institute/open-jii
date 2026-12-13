import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { RequestCommandData } from "../../../core/models/request.ts";
import { requireOpenBorrower } from "../../services/borrower.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function createRequest(
  tx: Transaction,
  actor: Actor,
  command: Extract<RequestCommandData, { action: "createRequest" }>,
  now: Date,
) {
  await requireOpenBorrower(tx, command.requesterPersonId);
  const startsAt = new Date(command.startsAt);
  const endsAt = new Date(command.endsAt);
  if (endsAt <= startsAt || endsAt <= now)
    throw new Error("Request end must follow its start and be in the future");
  const [request] = await tx
    .insert(s.requests)
    .values({
      requesterPersonId: command.requesterPersonId,
      projectId: command.projectId,
      typeId: command.typeId,
      quantity: command.quantity,
      locationId: command.locationId,
      notes: command.notes,
      startsAt,
      endsAt,
    })
    .returning();
  await writeEvent(tx, actor.id, "request_created", null, {
    requestId: request.id,
    typeId: request.typeId,
    quantity: request.quantity,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
  });
  return { id: request.id };
}
