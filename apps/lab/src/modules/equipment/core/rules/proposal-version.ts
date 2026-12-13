import type { ProposalRecord } from "../models/proposal.ts";
export function requireProposalVersion(
	proposal: ProposalRecord,
	version: number,
) {
	if (proposal.version !== version)
		throw new Error(
			"This proposal changed in another window. Reload it before continuing.",
		);
}
