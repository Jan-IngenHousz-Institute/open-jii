import { eq } from "drizzle-orm";
import type { Actor } from "../../../../../common/transaction.server";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import type { RequestCommandData } from "../../../core/models/request";
import { executeWorkflow } from "../../services/register-workflow.server";
export async function checkOutReservation(
	db: Database,
	actor: Actor,
	command: Extract<RequestCommandData, { action: "checkoutReservation" }>,
) {
	const [reservation] = await db
		.select()
		.from(s.allocations)
		.where(eq(s.allocations.id, command.id));
	if (!reservation || reservation.status !== "planned")
		throw new Error("The planned reservation was not found");
	const [asset] = await db
		.select()
		.from(s.assets)
		.where(eq(s.assets.id, reservation.assetId));
	return executeWorkflow(db, actor, {
		action: "allocate",
		tags: [asset.assetTag],
		includeChildren: true,
		personId: reservation.personId,
		projectId: reservation.projectId,
		locationId: reservation.locationId,
		expectedEndAt: reservation.expectedEndAt?.toISOString() ?? null,
		reservationId: reservation.id,
		requestId: command.requestId ?? reservation.requestId,
	});
}
