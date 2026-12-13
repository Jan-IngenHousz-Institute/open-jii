import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { database } from "../../../db/client.server.ts";
import {
  ensureAdmin,
  ensureSession,
  ensureSessionWithAdministration,
} from "../../identity/presentation/auth.functions.ts";
import {
  administrativeWorkflowActions,
  executeWorkflow,
} from "../application/services/register-workflow.server.ts";
import { readRegister } from "../application/use-cases/read-register/read-register.server.ts";
import { readTimeline } from "../application/use-cases/read-unit-timeline/read-unit-timeline.server.ts";
import { workflowSchema } from "../core/models/workflow.ts";
export const getRegister = createServerFn({ method: "GET" }).handler(async () => {
  await ensureSession();
  return readRegister(database().db);
});
export const getTimeline = createServerFn({ method: "GET" })
  .validator(z.object({ tag: z.string().min(1) }))
  .handler(async ({ data }) => {
    await ensureSession();
    return readTimeline(database().db, data.tag);
  });
export const runWorkflow = createServerFn({ method: "POST" })
  .validator(workflowSchema)
  .handler(async ({ data }) => {
    // Returns of proposal custody are administration; other returns are ordinary.
    const session = administrativeWorkflowActions.includes(data.action)
      ? await ensureAdmin()
      : data.action === "return"
        ? await ensureSessionWithAdministration()
        : await ensureSession();
    try {
      return await executeWorkflow(database().db, session.user, data);
    } catch (error) {
      if (
        error instanceof Error &&
        "cause" in error &&
        error.cause &&
        typeof error.cause === "object" &&
        "code" in error.cause
      ) {
        if (error.cause.code === "23P01")
          throw new Error(
            "This unit has an overlapping reservation or allocation. Check its upcoming reservations.",
          );
        if (error.cause.code === "23505")
          throw new Error(
            "The serial, tag or active allocation already exists. Refresh the register and try again.",
          );
      }
      throw error;
    }
  });
