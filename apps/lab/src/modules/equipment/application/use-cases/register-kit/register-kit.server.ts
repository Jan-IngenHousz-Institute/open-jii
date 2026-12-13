import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { registerUnit } from "../../services/unit-registration.server.ts";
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
