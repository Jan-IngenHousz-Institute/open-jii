import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/** One released version, read-only; held until a calibration and a number are chosen. */
export const useCalibrationDefinitionVersion = (
  definitionId: string | null,
  version: number | null,
) =>
  useQuery(
    orpc.iot.getCalibrationDefinitionVersion.queryOptions({
      input: { definitionId: definitionId ?? "", version: version ?? 1 },
      enabled: definitionId !== null && version !== null,
    }),
  );
