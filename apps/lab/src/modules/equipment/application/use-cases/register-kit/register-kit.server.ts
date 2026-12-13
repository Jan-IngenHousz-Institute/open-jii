import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { registerUnit } from "../../services/unit-registration.server";
export async function registerKit(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "registerKit" }>,
	run: WorkflowRun,
) {
	const { affected } = run;
	const root = await registerUnit(tx, actor, {
		...command.ambyte,
		typeKey: "ambyte",
		parentTag: "",
	});
	affected.push(root.assetTag);
	for (const serialNumber of command.ambitSerials)
		affected.push(
			(
				await registerUnit(tx, actor, {
					...command.ambyte,
					typeKey: "ambit",
					serialNumber,
					source: "standard",
					parentTag: root.assetTag,
				})
			).assetTag,
		);
}
