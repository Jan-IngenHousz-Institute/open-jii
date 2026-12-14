import { oc } from "@orpc/contract";
import { z } from "zod";

import { zPaginated, zPaginationQuery } from "../../shared/listing.ts";
import { zDraftValidation, zValidateProtocolJson, zValidateWorkbookDraft } from "./draft.schema.ts";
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
  listAgentWrites: accessChecked
    .route({ method: "GET", path: "/api/v1/agent-changes/writes", successStatus: 200 })
    .input(zPaginationQuery.extend({ clientId: z.string().min(1) }))
    .output(zPaginated(zAgentWrite)),
  validateWorkbookDraft: oc
    .route({ method: "POST", path: "/api/v1/agent-changes/validate/workbook", successStatus: 200 })
    .input(zValidateWorkbookDraft)
    .output(zDraftValidation),
  validateProtocolJson: oc
    .route({ method: "POST", path: "/api/v1/agent-changes/validate/protocol", successStatus: 200 })
    .input(zValidateProtocolJson)
    .output(zDraftValidation),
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
