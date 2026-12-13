import type { KitNotice, KitParameters, KitSuggestion } from "./kit-rule.ts";

export type ProposalPreview = {
  lines: (KitSuggestion & { itemName: string })[];
  notices: KitNotice[];
  parameters: KitParameters;
  loanDays: number;
  fingerprint: string;
};
