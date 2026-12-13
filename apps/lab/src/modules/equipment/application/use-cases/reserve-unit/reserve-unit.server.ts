import { eq } from "drizzle-orm";
import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import * as s from "../../../../../db/schema";
import type { RequestCommandData } from "../../../core/models/request";
import { requireOpenBorrower } from "../../services/borrower.server";
import { writeEvent } from "../../services/register-events.server";
import { assertAllocationWindow } from "../../services/request-delivery.server";
export async function reserveUnit(
	tx: Transaction,
	actor: Actor,
	command: Extract<RequestCommandData, { action: "reserve" }>,
	now: Date,
) {
	await requireOpenBorrower(tx, command.personId);
	const startsAt = new Date(command.startsAt);
	const expectedEndAt = new Date(command.endsAt);
	if (startsAt <= now || expectedEndAt <= startsAt)
		throw new Error(
			"Reservation start must be in the future and end after its start",
		);
	const [asset] = await tx
		.select()
		.from(s.assets)
		.where(eq(s.assets.assetTag, command.tag));
	if (!asset || asset.status === "retired" || asset.status === "lost")
		throw new Error("A retired, lost or unknown unit cannot be reserved");
	await assertAllocationWindow(tx, asset, startsAt, expectedEndAt);
	const [reservation] = await tx
		.insert(s.allocations)
		.values({
			assetId: asset.id,
			personId: command.personId,
			projectId: command.projectId,
			locationId: command.locationId,
			startsAt,
			expectedEndAt,
			status: "planned",
			createdBy: actor.id,
			purpose: command.purpose,
			notes: command.notes,
		})
		.returning();
	await writeEvent(tx, actor.id, "reserved", asset.id, {
		reservationId: reservation.id,
		startsAt: startsAt.toISOString(),
		expectedEndAt: expectedEndAt.toISOString(),
		personId: command.personId,
	});
	return { id: reservation.id };
}
