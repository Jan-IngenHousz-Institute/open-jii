import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { registerUnit } from "../../services/unit-registration.server.ts";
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
