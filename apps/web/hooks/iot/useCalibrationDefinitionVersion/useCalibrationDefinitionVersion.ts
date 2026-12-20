import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/** One released version, read-only; held until a number is chosen. */
export const useCalibrationDefinitionVersion = (definitionId: string, version: number | null) =>
  useQuery(
    orpc.iot.getCalibrationDefinitionVersion.queryOptions({
      input: { definitionId, version: version ?? 1 },
      enabled: version !== null,
    }),
  );
