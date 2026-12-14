import { oc } from "@orpc/contract";
import { z } from "zod";

import { zPaginated, zPaginationQuery } from "../../shared/listing.ts";
import { zDraftValidation, zValidateProtocolJson, zValidateWorkbookDraft } from "./draft.schema.ts";
import {
  zCommittedProposal,
  zCreateProposal,
  zDeclinedProposal,
  zPendingProposal,
  zProposalId,
  zProposalStatus,
  zReviewProposal,
} from "./proposal.schema.ts";
import { zGetRunResult, zRecordRunResult, zRunResult } from "./run-result.schema.ts";

const limited = oc.errors({
  rate_limited: { status: 429, data: z.object({ retryAfterSeconds: z.int().positive() }) },
});
const revisionChecked = limited.errors({
  stale_source: {
    status: 409,
    message: "Refresh the changed source and submit a replacement for review.",
  },
});

export const agentChangeContract = {
  createProposal: revisionChecked
    .errors({ idempotency_conflict: { status: 409 } })
    .route({ method: "POST", path: "/api/v1/agent-changes/proposals", successStatus: 200 })
    .input(zCreateProposal)
    .output(zProposalStatus),
  getProposalStatus: oc
    .route({
      method: "GET",
      path: "/api/v1/agent-changes/proposals/{proposalId}",
      successStatus: 200,
    })
    .input(zProposalId)
    .output(zProposalStatus),
  listPendingProposals: oc
    .route({ method: "GET", path: "/api/v1/agent-changes/proposals", successStatus: 200 })
    .input(zPaginationQuery)
    .output(zPaginated(zPendingProposal)),
  approveProposal: revisionChecked
    .route({
      method: "POST",
      path: "/api/v1/agent-changes/proposals/{proposalId}/approve",
      successStatus: 200,
    })
    .input(zReviewProposal)
    .output(zCommittedProposal),
  declineProposal: oc
    .route({
      method: "POST",
      path: "/api/v1/agent-changes/proposals/{proposalId}/decline",
      successStatus: 200,
    })
    .input(zReviewProposal)
    .output(zDeclinedProposal),
  validateWorkbookDraft: oc
    .route({ method: "POST", path: "/api/v1/agent-changes/validate/workbook", successStatus: 200 })
    .input(zValidateWorkbookDraft)
    .output(zDraftValidation),
  validateProtocolJson: oc
    .route({ method: "POST", path: "/api/v1/agent-changes/validate/protocol", successStatus: 200 })
    .input(zValidateProtocolJson)
    .output(zDraftValidation),
  recordRunResult: limited
    .errors({ idempotency_conflict: { status: 409 } })
    .route({
      method: "POST",
      path: "/api/v1/agent-changes/workbooks/{workbookId}/run-results",
      successStatus: 200,
    })
    .input(zRecordRunResult)
    .output(zRunResult),
  getRunResult: oc
    .route({
      method: "GET",
      path: "/api/v1/agent-changes/workbooks/{workbookId}/run-results",
      successStatus: 200,
    })
    .input(zGetRunResult)
    .output(zRunResult),
};
