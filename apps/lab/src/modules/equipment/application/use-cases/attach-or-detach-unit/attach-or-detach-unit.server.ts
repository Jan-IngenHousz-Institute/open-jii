import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { findUnitByTag } from "../../../infrastructure/repositories/units.repository.server.ts";
import { changeKitMembership } from "../../services/kit-membership.server.ts";
export async function attachOrDetachUnit(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "attach" | "detach" }>,
	run: WorkflowRun,
) {
	const { affected } = run;
	const asset = await findUnitByTag(tx, command.tag);
	const parent =
		command.action === "attach"
			? await findUnitByTag(tx, command.parentTag)
			: null;
	const warnings = await changeKitMembership(tx, actor.id, asset, parent);
	run.warnings = [...(run.warnings ?? []), ...warnings];
	affected.push(asset.assetTag);
}
