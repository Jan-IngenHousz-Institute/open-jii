import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import * as s from "../../../../../db/schema";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { writeEvent } from "../../services/register-events.server";
export async function createLocation(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "createLocation" }>,
	_run: WorkflowRun,
) {
	const { action: _, ...values } = command;
	const [place] = await tx.insert(s.locations).values(values).returning();
	await writeEvent(tx, actor.id, "location_created", null, {
		locationId: place.id,
	});
}
