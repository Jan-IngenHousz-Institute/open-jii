import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { findUnitByTag } from "../../../infrastructure/repositories/units.repository.server";
import { writeEvent } from "../../services/register-events.server";
export async function addUnitNote(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "note" }>,
	run: WorkflowRun,
) {
	const { affected } = run;
	const asset = await findUnitByTag(tx, command.tag);
	await writeEvent(tx, actor.id, "note", asset.id, {
		notes: command.notes,
	});
	affected.push(asset.assetTag);
}
