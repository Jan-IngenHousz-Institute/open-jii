import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import * as s from "../../../../../db/schema";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { assertUsable } from "../../../core/rules/unit-status";
import { findUnitByTag } from "../../../infrastructure/repositories/units.repository.server";
import { writeEvent } from "../../services/register-events.server";
export async function reportFault(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "reportError" }>,
	run: WorkflowRun,
) {
	const { affected } = run;
	const asset = await findUnitByTag(tx, command.tag);
	assertUsable(asset);
	const [error] = await tx
		.insert(s.errors)
		.values({
			assetId: asset.id,
			openedBy: actor.id,
			source: "manual",
			code: command.code,
			message: command.message,
			severity: command.severity,
		})
		.returning();
	await writeEvent(tx, actor.id, "error_opened", asset.id, {
		errorId: error.id,
		code: command.code,
		message: command.message,
		severity: command.severity,
	});
	affected.push(asset.assetTag);
}
