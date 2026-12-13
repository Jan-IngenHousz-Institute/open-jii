import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import * as s from "../../../../../db/schema";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { writeEvent } from "../../services/register-events.server";
export async function createPerson(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "createPerson" }>,
	_run: WorkflowRun,
) {
	const { action: _, ...values } = command;
	const [person] = await tx.insert(s.people).values(values).returning();
	await writeEvent(tx, actor.id, "person_created", null, {
		personId: person.id,
	});
}
