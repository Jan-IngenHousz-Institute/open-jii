import { queryOptions } from "@tanstack/react-query";

import {
  getMyProposals,
  getProposal,
  getProposalCatalogue,
  getProposalQueue,
} from "./proposals.functions.ts";
export const proposalCatalogueQueryFor = (open = false) =>
  queryOptions({
    queryKey: ["proposal-catalogue", open ? "open" : "member"],
    queryFn: () => getProposalCatalogue(),
  });
export const proposalCatalogueQuery = proposalCatalogueQueryFor();
export const myProposalsQuery = (userId: string) =>
  queryOptions({
    queryKey: ["proposals", userId],
    queryFn: () => getMyProposals(),
  });
export const proposalQuery = (id: string, userId: string, open = false) =>
  queryOptions({
    queryKey: ["proposals", userId, id, open ? "open" : "member"],
    queryFn: () => getProposal({ data: { id } }),
  });
export type ProposalDetail = Awaited<ReturnType<typeof getProposal>>;
export type MemberProposalDetail = Exclude<ProposalDetail, { openAccess: true }>;
export type ProposalCatalogue = Awaited<ReturnType<typeof getProposalCatalogue>>;

export const proposalQueueQuery = (userId: string) =>
  queryOptions({
    queryKey: ["proposals", userId, "queue"],
    queryFn: () => getProposalQueue(),
  });
export type ProposalQueueRow = Awaited<ReturnType<typeof getProposalQueue>>[number];
