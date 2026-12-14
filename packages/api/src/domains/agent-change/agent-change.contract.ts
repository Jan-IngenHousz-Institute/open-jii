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
import {
  RUN_RESULT_BODY_LIMIT_BYTES,
  zGetRunResult,
  zRecordRunResult,
  zRunResult,
} from "./run-result.schema.ts";

const limited = oc.errors({
  rate_limited: { status: 429, data: z.object({ retryAfterSeconds: z.int().positive() }) },
});
const accessChecked = oc.errors({ access_lost: { status: 403 } });
const revisionChecked = limited.errors({
  access_lost: { status: 403 },
  stale_source: {
    status: 409,
    message: "Refresh the changed source and submit a replacement for review.",
  },
});

const transitionErrors = {
  expired: { status: 410 },
  declined: { status: 409 },
  replaced: { status: 409 },
  already_committed: { status: 409 },
};
const decisionErrors = { ...transitionErrors, hash_mismatch: { status: 409 } };

export const agentChangeContract = {
  createProposal: revisionChecked
    .errors({ ...transitionErrors, idempotency_conflict: { status: 409 } })
    .route({ method: "POST", path: "/api/v1/agent-changes/proposals", successStatus: 200 })
    .input(zCreateProposal)
    .output(zProposalStatus),
  getProposalStatus: accessChecked
    .route({
      method: "GET",
      path: "/api/v1/agent-changes/proposals/{proposalId}",
      successStatus: 200,
    })
    .input(zProposalId)
    .output(zProposalStatus),
  listPendingProposals: accessChecked
    .route({ method: "GET", path: "/api/v1/agent-changes/proposals", successStatus: 200 })
    .input(zPaginationQuery)
    .output(zPaginated(zPendingProposal)),
  approveProposal: revisionChecked
    .errors(decisionErrors)
    .route({
      method: "POST",
      path: "/api/v1/agent-changes/proposals/{proposalId}/approve",
      successStatus: 200,
    })
    .input(zReviewProposal)
    .output(zCommittedProposal),
  declineProposal: accessChecked
    .errors(decisionErrors)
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
