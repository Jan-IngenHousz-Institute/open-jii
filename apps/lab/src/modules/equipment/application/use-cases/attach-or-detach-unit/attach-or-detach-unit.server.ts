import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { findUnitByTag } from "../../../infrastructure/repositories/units.repository.server";
import { changeKitMembership } from "../../services/kit-membership.server";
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
