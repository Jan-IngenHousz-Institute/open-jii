import { eq } from "drizzle-orm";
import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import * as s from "../../../../../db/schema";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { assertUsable, custodyStatusAt } from "../../../core/rules/unit-status";
import {
	findActiveCustody,
	findLocation,
	selectUnits,
} from "../../../infrastructure/repositories/units.repository.server";
import { writeEvent } from "../../services/register-events.server";
export async function moveUnits(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "move" }>,
	run: WorkflowRun,
) {
	const { affected } = run;
	const place = await findLocation(tx, command.locationId);
	for (const asset of await selectUnits(tx, command.tags)) {
		assertUsable(asset);
		const allocation = await findActiveCustody(tx, asset);
		if (!allocation)
			throw new Error(`${asset.assetTag} has no active allocation to move`);
		await tx
			.update(s.allocations)
			.set({ locationId: place.id })
			.where(eq(s.allocations.id, allocation.id));
		if (asset.status === "allocated" || asset.status === "deployed")
			await tx
				.update(s.assets)
				.set({ status: custodyStatusAt(place.kind) })
				.where(eq(s.assets.id, asset.id));
		await writeEvent(tx, actor.id, "moved", asset.id, {
			fromLocationId: allocation.locationId,
			locationId: place.id,
			notes: command.notes,
		});
		affected.push(asset.assetTag);
	}
}
