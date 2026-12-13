import { domainTransaction } from "../../../../common/transaction.server.ts";
import type { Actor } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import { requireRole } from "../../../identity/core/rules/auth-policy.ts";
import { workflowSchema } from "../../core/models/workflow.ts";
import type { WorkflowInput, WorkflowRun } from "../../core/models/workflow.ts";
import { addUnitNote } from "../use-cases/add-unit-note/add-unit-note.server.ts";
import { attachOrDetachUnit } from "../use-cases/attach-or-detach-unit/attach-or-detach-unit.server.ts";
import { changeUnitStatus } from "../use-cases/change-unit-status/change-unit-status.server.ts";
import { checkOutUnits } from "../use-cases/check-out-units/check-out-units.server.ts";
import { createInstrumentType } from "../use-cases/create-instrument-type/create-instrument-type.server.ts";
import { createLocation } from "../use-cases/create-location/create-location.server.ts";
import { createPerson } from "../use-cases/create-person/create-person.server.ts";
import { createProject } from "../use-cases/create-project/create-project.server.ts";
import { moveUnits } from "../use-cases/move-units/move-units.server.ts";
import { registerKit } from "../use-cases/register-kit/register-kit.server.ts";
import { registerUnits } from "../use-cases/register-units/register-units.server.ts";
import { reportFault } from "../use-cases/report-fault/report-fault.server.ts";
import { resolveFault } from "../use-cases/resolve-fault/resolve-fault.server.ts";
import { returnUnits } from "../use-cases/return-units/return-units.server.ts";
import { setKitRole } from "../use-cases/set-kit-role/set-kit-role.server.ts";
import { setUnitMaintenance } from "../use-cases/set-unit-maintenance/set-unit-maintenance.server.ts";
import { updateUnitFields } from "../use-cases/update-unit-fields/update-unit-fields.server.ts";
import { closeProposalsForAssets } from "./proposal-lifecycle.server.ts";
export const administrativeWorkflowActions: readonly string[] = [
  "retire",
  "createLocation",
  "createPerson",
  "createProject",
  "createType",
  "setTypeKitRole",
];
export async function executeWorkflow(db: Database, actor: Actor, input: WorkflowInput) {
  requireRole(actor.role, "user");
  const command = workflowSchema.parse(input);
  if (administrativeWorkflowActions.includes(command.action)) requireRole(actor.role, "admin");
  return domainTransaction(db, async (tx) => {
    const run: WorkflowRun = { affected: [], now: new Date() };
    switch (command.action) {
      case "updateFields":
        await updateUnitFields(tx, actor, command, run);
        break;
      case "register":
        await registerUnits(tx, actor, command, run);
        break;
      case "registerKit":
        await registerKit(tx, actor, command, run);
        break;
      case "allocate":
        await checkOutUnits(tx, actor, command, run);
        break;
      case "return":
        await returnUnits(tx, actor, command, run);
        break;
      case "move":
        await moveUnits(tx, actor, command, run);
        break;
      case "reportError":
        await reportFault(tx, actor, command, run);
        break;
      case "resolveError":
        await resolveFault(tx, actor, command, run);
        break;
      case "attach":
      case "detach":
        await attachOrDetachUnit(tx, actor, command, run);
        break;
      case "maintenance":
        await setUnitMaintenance(tx, actor, command, run);
        break;
      case "retire":
      case "lost":
      case "found":
        await changeUnitStatus(tx, actor, command, run);
        break;
      case "note":
        await addUnitNote(tx, actor, command, run);
        break;
      case "createLocation":
        await createLocation(tx, actor, command, run);
        break;
      case "createPerson":
        await createPerson(tx, actor, command, run);
        break;
      case "createProject":
        await createProject(tx, actor, command, run);
        break;
      case "setTypeKitRole":
        await setKitRole(tx, actor, command, run);
        break;
      case "createType":
        await createInstrumentType(tx, actor, command, run);
        break;
    }
    if (command.action === "return" || command.action === "lost")
      await closeProposalsForAssets(tx, actor.id, run.affected);
    return {
      tags: run.affected,
      ...(run.warnings?.length ? { warnings: run.warnings } : {}),
      ...(run.fulfilledRequest ? { fulfilledRequest: run.fulfilledRequest } : {}),
    };
  });
}
