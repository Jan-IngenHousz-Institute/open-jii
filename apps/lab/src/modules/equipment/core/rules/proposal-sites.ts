import type { ProposalContents } from "../models/proposal.ts";
export function requireProposalTeamSites(saved: ProposalContents, sites: { key: string }[]) {
  for (const line of saved.lines.filter((line) => line.adminAdded)) {
    if (!sites.some((site) => site.key === line.siteKey))
      throw new Error(
        "Keep sites with items added by the team. Discuss a site change in the conversation before resubmitting.",
      );
  }
}
