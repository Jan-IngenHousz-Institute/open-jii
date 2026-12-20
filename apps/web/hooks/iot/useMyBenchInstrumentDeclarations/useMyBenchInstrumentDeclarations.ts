import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/** The declared instruments of every organization the operator belongs to, in one read. */
export const useMyBenchInstrumentDeclarations = (options?: { enabled?: boolean }) =>
  useQuery(
    orpc.iot.listMyBenchInstrumentDeclarations.queryOptions({
      enabled: options?.enabled ?? true,
    }),
  );
