import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { changeTypeKitRole } from "../../services/kit-roles.server";
export async function setKitRole(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "setTypeKitRole" }>,
	_run: WorkflowRun,
) {
	await changeTypeKitRole(
		tx,
		actor.id,
		command.typeId,
		command.kitRole,
		command.reason,
	);
}
