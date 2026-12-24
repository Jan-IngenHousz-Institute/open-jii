import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/** The declared instruments of one organization, which only its members may list. */
export const useBenchInstrumentDeclarations = (
  organizationId: string | null,
  options?: { enabled?: boolean },
) =>
  useQuery(
    orpc.iot.listBenchInstrumentDeclarations.queryOptions({
      input: { organizationId: organizationId ?? "" },
      enabled: (options?.enabled ?? true) && organizationId !== null,
    }),
  );
