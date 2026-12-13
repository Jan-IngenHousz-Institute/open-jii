import { domainTransaction } from "../../../../common/transaction.server.ts";
import type { Actor } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import { requireRole } from "../../../identity/core/rules/auth-policy.ts";
import { requestCommand } from "../../core/models/request.ts";
import type { RequestCommand } from "../../core/models/request.ts";
import { cancelReservation } from "../use-cases/cancel-reservation/cancel-reservation.server.ts";
import { checkOutReservation } from "../use-cases/check-out-reservation/check-out-reservation.server.ts";
import { createRequest } from "../use-cases/create-request/create-request.server.ts";
import { decideRequest } from "../use-cases/decide-request/decide-request.server.ts";
import { reserveUnit } from "../use-cases/reserve-unit/reserve-unit.server.ts";
export async function executeRequest(db: Database, actor: Actor, input: RequestCommand) {
  requireRole(actor.role, "user");
  const command = requestCommand.parse(input);
  if (command.action === "checkoutReservation") return checkOutReservation(db, actor, command);
  return domainTransaction(db, async (tx) => {
    const now = new Date();
    if (command.action === "createRequest") return createRequest(tx, actor, command, now);
    if (command.action === "decideRequest") return decideRequest(tx, actor, command, now);
    if (command.action === "reserve") return reserveUnit(tx, actor, command, now);
    return cancelReservation(tx, actor, command);
  });
}
