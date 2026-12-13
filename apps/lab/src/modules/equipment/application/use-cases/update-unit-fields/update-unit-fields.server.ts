import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { validateTypeFields } from "../../../core/rules/type-fields.ts";
import { assertUsable } from "../../../core/rules/unit-status.ts";
import {
  findUnitByTag,
  findUnitType,
} from "../../../infrastructure/repositories/units.repository.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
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
  await tx.update(s.assets).set({ fieldValues: values }).where(eq(s.assets.id, asset.id));
  await writeEvent(tx, actor.id, "type_fields_updated", asset.id, {
    before: asset.fieldValues,
    values,
  });
  affected.push(asset.assetTag);
}
