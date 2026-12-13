import { eq } from "drizzle-orm";
import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server";
import * as s from "../../../../../db/schema";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow";
import { validateTypeFields } from "../../../core/rules/type-fields";
import { assertUsable } from "../../../core/rules/unit-status";
import {
	findUnitByTag,
	findUnitType,
} from "../../../infrastructure/repositories/units.repository.server";
import { writeEvent } from "../../services/register-events.server";
export async function updateUnitFields(
	tx: Transaction,
	actor: Actor,
	command: Extract<Workflow, { action: "updateFields" }>,
	run: WorkflowRun,
) {
	const { affected } = run;
	const asset = await findUnitByTag(tx, command.tag);
	assertUsable(asset);
	const type = await findUnitType(tx, asset);
	const values = validateTypeFields(type.fieldSchema, command.fieldValues);
	await tx
		.update(s.assets)
		.set({ fieldValues: values })
		.where(eq(s.assets.id, asset.id));
	await writeEvent(tx, actor.id, "type_fields_updated", asset.id, {
		before: asset.fieldValues,
		values,
	});
	affected.push(asset.assetTag);
}
