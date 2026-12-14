import { z } from "zod";

import {
  zCreateMacroRequestBody,
  zInlineMacroExecutionRequestBody,
} from "../macro/macro.schema.ts";
import { zCreateWorkbookRequestBody } from "../workbook/workbook.schema.ts";
import { zAgentWorkbookDraft, zMacroRevision, zSourceRevision } from "./draft.schema.ts";

const zMacroCode = zInlineMacroExecutionRequestBody.shape.code;

export const zProposedChange = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("create_macro"),
    ...zCreateMacroRequestBody.pick({ name: true, description: true, language: true }).shape,
    code: zMacroCode,
    forkedFrom: zMacroRevision.optional(),
  }),
  z.strictObject({
    kind: z.literal("update_macro"),
    expected: zMacroRevision,
    code: zMacroCode,
  }),
  z.strictObject({
    kind: z.literal("create_workbook"),
    ...zCreateWorkbookRequestBody.pick({ name: true, description: true }).shape,
    forkedFrom: zSourceRevision.optional(),
    draft: zAgentWorkbookDraft,
  }),
  z.strictObject({
    kind: z.literal("update_workbook"),
    expected: zSourceRevision,
    draft: zAgentWorkbookDraft,
  }),
]);

export const zCreateProposal = z.strictObject({
  idempotencyKey: z.string().trim().min(1).max(128),
  replacesProposalId: z.guid().optional(),
  organizationId: z.guid(),
  visibility: z.literal("private"),
  change: zProposedChange,
});

export const zProposalId = z.strictObject({ proposalId: z.guid() });
export const zReviewProposal = zProposalId.extend({ payloadHash: z.hash("sha256") });

export const zChangeReceipt = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("macro"),
    receiptId: z.guid(),
    macro: zMacroRevision,
    url: z.httpUrl(),
  }),
  z.strictObject({
    kind: z.literal("workbook"),
    receiptId: z.guid(),
    workbook: zSourceRevision,
    url: z.httpUrl(),
    macros: z.array(z.strictObject({ macroId: z.guid(), url: z.httpUrl() })),
  }),
]);

const zProposalSummary = zReviewProposal.extend({
  organizationId: z.guid(),
  visibility: z.literal("private"),
  originatingClient: z.string().min(1),
  expiresAt: z.iso.datetime(),
});

export const zPendingProposal = zProposalSummary
  .extend({
    status: z.literal("pending"),
    reviewUrl: z.httpUrl(),
    change: zProposedChange,
    triedInRun: z
      .strictObject({
        workbookId: z.guid(),
        runId: z.guid(),
        payloadHash: zReviewProposal.shape.payloadHash,
      })
      .optional(),
  })
  .refine(
    (proposal) => !proposal.triedInRun || proposal.triedInRun.payloadHash === proposal.payloadHash,
    { path: ["triedInRun", "payloadHash"], message: "Trial must match the reviewed change" },
  );

export const zCommittedProposal = zProposalSummary.extend({
  status: z.literal("committed"),
  receipt: zChangeReceipt,
});

export const zDeclinedProposal = zProposalSummary.extend({ status: z.literal("declined") });

export const zProposalStatus = z.discriminatedUnion("status", [
  zPendingProposal,
  zCommittedProposal,
  zDeclinedProposal,
  zProposalSummary.extend({ status: z.literal("expired") }),
  zProposalSummary.extend({ status: z.literal("replaced"), replacedByProposalId: z.guid() }),
]);

export type ProposedChange = z.infer<typeof zProposedChange>;
export type CreateProposal = z.infer<typeof zCreateProposal>;
export type ReviewProposal = z.infer<typeof zReviewProposal>;
export type ChangeReceipt = z.infer<typeof zChangeReceipt>;
export type PendingProposal = z.infer<typeof zPendingProposal>;
export type ProposalStatus = z.infer<typeof zProposalStatus>;
