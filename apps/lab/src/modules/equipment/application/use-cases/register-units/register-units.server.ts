import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { registerUnit } from "../../services/unit-registration.server";
export async function registerUnits(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "register" }>,
	run: WorkflowRun,
) {
	const { affected } = run;
	run.warnings ??= [];
	for (const input of command.assets)
		affected.push(
			(await registerUnit(tx, actor, input, run.warnings)).assetTag,
		);
}
