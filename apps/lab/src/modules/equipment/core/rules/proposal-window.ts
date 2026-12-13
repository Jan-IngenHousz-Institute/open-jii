import type { ProposalRecord } from "../models/proposal.ts";
import { loanWindow } from "./proposal-loan.ts";
export function proposalLoanWindow(proposal: ProposalRecord) {
  if (!proposal.collectOn || !proposal.returnBy) throw new Error("The proposal needs loan dates");
  const result = loanWindow(proposal.collectOn, proposal.returnBy);
  if (result.endsAt <= new Date()) throw new Error("The proposal loan window has ended");
  return result;
}
