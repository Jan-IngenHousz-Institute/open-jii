import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import * as s from "../../../../../db/schema";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { writeEvent } from "../../services/register-events.server";
export async function createInstrumentType(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "createType" }>,
	_run: WorkflowRun,
) {
	const { action: _, ...values } = command;
	const [type] = await tx.insert(s.assetTypes).values(values).returning();
	await writeEvent(tx, actor.id, "type_created", null, {
		typeId: type.id,
	});
}
