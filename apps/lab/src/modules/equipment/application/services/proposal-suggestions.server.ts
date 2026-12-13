import { createHash } from "node:crypto";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import type { ProposalPreview } from "../../core/models/proposal-preview.ts";
import type { ProposalDraftState } from "../../core/models/proposal.ts";
import { suggestKit } from "../../core/rules/kit-suggestion.ts";
import { completeProposalAnswers } from "../../core/rules/proposal-answers.ts";
import { proposalLineCountRole } from "../../core/rules/proposal-line-role.ts";
import { readProposalConfiguration } from "../../infrastructure/repositories/proposal-configuration.repository.server.ts";
export async function buildProposalPreview(tx: Database | Transaction, state: ProposalDraftState) {
  const answers = completeProposalAnswers(state);
  const config = await readProposalConfiguration(tx);
  if (!config.parameters)
    throw new Error(
      "Kit parameters haven't been set up. Ask the equipment team to configure them before continuing.",
    );
  const result = suggestKit(answers, config.rules, config.parameters);
  for (const line of result.lines) proposalLineCountRole(line, config.rules);
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        answers,
        rules: config.rules,
        parameters: config.parameters,
        unmapped: config.unmapped,
      }),
    )
    .digest("hex");
  const notices = [
    ...result.notices,
    ...answers.sites.flatMap((site) =>
      config.unmapped.map((key) => ({
        siteKey: site.key,
        ruleKey: key,
        reason: "A kit item needs a catalogue mapping. The equipment team will review it.",
        team: true,
      })),
    ),
  ];
  const items = [
    ...config.types.map((row) => ({ ...row, itemKind: "asset_type" as const })),
    ...config.consumables.map((row) => ({
      ...row,
      id: null,
      itemKind: "consumable" as const,
    })),
  ];
  const lines = result.lines.map((line) => ({
    ...line,
    itemName:
      items.find((item) => item.itemKind === line.itemKind && item.key === line.itemKey)?.name ??
      line.itemKey,
  }));
  return {
    answers,
    config,
    kit: {
      lines,
      notices,
      parameters: result.parameters,
      loanDays: result.loanDays,
      fingerprint,
    } satisfies ProposalPreview,
  };
}
