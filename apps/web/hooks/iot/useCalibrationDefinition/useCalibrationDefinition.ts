import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/** `freshOnMount` asks again each time the caller mounts, whatever copy the web holds. */
export const useCalibrationDefinition = (
  definitionId: string | null,
  options?: { enabled?: boolean; freshOnMount?: boolean },
) =>
  useQuery(
    orpc.iot.getCalibrationDefinition.queryOptions({
      input: { definitionId: definitionId ?? "" },
      enabled: (options?.enabled ?? true) && definitionId !== null,
      ...(options?.freshOnMount ? { refetchOnMount: "always" } : {}),
    }),
  );
