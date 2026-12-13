import type { Transaction } from "../../../../common/transaction.server.ts";
import type { ProposalRecord } from "../../core/models/proposal.ts";
import { proposalLoanWindow } from "../../core/rules/proposal-window.ts";
import { availableCapacity } from "../use-cases/read-capacity/read-capacity.server.ts";
export async function proposalCapacityWarnings(
  tx: Transaction,
  proposal: ProposalRecord,
  lines: {
    typeId: string | null;
    quantity: number;
    itemKind: string;
    countRole: string;
  }[],
) {
  const { startsAt, endsAt } = proposalLoanWindow(proposal);
  const quantities = new Map<string, number>();
  for (const line of lines)
    if (line.typeId && line.itemKind === "asset_type" && line.quantity > 0)
      quantities.set(line.typeId, (quantities.get(line.typeId) ?? 0) + line.quantity);
  const warnings = [];
  for (const [typeId, quantity] of quantities) {
    const capacity = await availableCapacity(tx, {
      typeId,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
    });
    if (quantity > capacity.available)
      warnings.push({ typeId, quantity, available: capacity.available });
  }
  return warnings;
}
