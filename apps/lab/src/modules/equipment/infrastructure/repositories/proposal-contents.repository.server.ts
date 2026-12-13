import { eq } from "drizzle-orm";
import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { ProposalRecord } from "../../core/models/proposal.ts";
export async function readProposalContents(
	tx: Database | Transaction,
	proposal: ProposalRecord,
) {
	const [sites, lines, types] = await Promise.all([
		tx
			.select()
			.from(s.proposalSites)
			.where(eq(s.proposalSites.proposalId, proposal.id))
			.orderBy(s.proposalSites.key),
		tx
			.select()
			.from(s.proposalLines)
			.where(eq(s.proposalLines.proposalId, proposal.id)),
		tx
			.select({ id: s.assetTypes.id, key: s.assetTypes.key })
			.from(s.assetTypes),
	]);
	const labelledLines = lines.map((row) => ({
		...row,
		siteKey: sites.find((site) => site.id === row.siteId)?.key ?? "",
		itemKey:
			row.consumableKey ??
			types.find((type) => type.id === row.typeId)?.key ??
			"",
	}));
	return { sites, lines: labelledLines };
}
