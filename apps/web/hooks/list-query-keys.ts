import { lists } from "@/lib/orpc";
import type { QueryKey } from "@tanstack/react-query";

// Browse and search share list keys so every mutation refreshes both.
export const listQueryKeys = {
  experiments: (): QueryKey[] => [lists.experiments.listExperiments.key()],
  protocols: (): QueryKey[] => [lists.protocols.listProtocols.key()],
  macros: (): QueryKey[] => [lists.macros.listMacros.key()],
  workbooks: (): QueryKey[] => [lists.workbooks.listWorkbooks.key()],
} as const;
