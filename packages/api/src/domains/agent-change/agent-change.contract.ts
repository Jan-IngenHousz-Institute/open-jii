import { oc } from "@orpc/contract";
import { z } from "zod";

import { zPaginated, zPaginationQuery } from "../../shared/listing.ts";
import {
  RUN_RESULT_BODY_LIMIT_BYTES,
  zGetRunResult,
  zRecordRunResult,
  zRunResult,
} from "./run-result.schema.ts";
import { zAgentWrite } from "./write.schema.ts";

const limited = oc.errors({
  rate_limited: { status: 429, data: z.object({ retryAfterSeconds: z.int().positive() }) },
});
const accessChecked = oc.errors({ access_lost: { status: 403 } });
export const agentChangeContract = {
  listDisconnectedApps: accessChecked
    .route({ method: "GET", path: "/api/v1/agent-changes/disconnected", successStatus: 200 })
    .input(z.object({}))
    .output(z.array(zAgentWrite.pick({ userId: true, clientId: true, clientName: true }))),
  listAgentWrites: accessChecked
    .route({ method: "GET", path: "/api/v1/agent-changes/writes", successStatus: 200 })
    .input(zPaginationQuery.extend({ clientId: z.string().min(1) }))
    .output(zPaginated(zAgentWrite)),
  recordRunResult: limited
    .errors({ idempotency_conflict: { status: 409 }, access_lost: { status: 403 } })
    .route({
      method: "POST",
      path: "/api/v1/agent-changes/workbooks/{workbookId}/run-results",
      description: `Record a browser run. Enforce a ${RUN_RESULT_BODY_LIMIT_BYTES}-byte JSON body limit before parsing.`,
      successStatus: 200,
    })
    .input(zRecordRunResult)
    .output(zRunResult),
  getRunResult: accessChecked
    .route({
      method: "GET",
      path: "/api/v1/agent-changes/workbooks/{workbookId}/run-results",
      successStatus: 200,
    })
    .input(zGetRunResult)
    .output(zRunResult),
};
