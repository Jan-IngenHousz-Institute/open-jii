import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { Workflow, WorkflowRun } from "../../../core/models/workflow.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function createProject(
  tx: Transaction,
  actor: Actor,
  command: Extract<Workflow, { action: "createProject" }>,
  _run: WorkflowRun,
) {
  if (command.startsOn && command.endsOn && command.endsOn < command.startsOn)
    throw new Error("Project end cannot precede start");
  const { action: _, ...values } = command;
  const [project] = await tx.insert(s.projects).values(values).returning();
  await writeEvent(tx, actor.id, "project_created", null, {
    projectId: project.id,
  });
}
