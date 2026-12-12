import { orpc } from "@/lib/orpc";
import type { QueryKey } from "@tanstack/react-query";

// Browse and search share list keys so every mutation refreshes both.
export const listQueryKeys = {
  experiments: (): QueryKey[] => [orpc.experiments.listExperiments.key()],
  protocols: (): QueryKey[] => [orpc.protocols.listProtocols.key()],
  macros: (): QueryKey[] => [orpc.macros.listMacros.key()],
  workbooks: (): QueryKey[] => [orpc.workbooks.listWorkbooks.key()],
} as const;
