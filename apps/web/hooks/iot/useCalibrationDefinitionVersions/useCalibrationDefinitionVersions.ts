import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/** The released versions only, the highest number first. */
export const useCalibrationDefinitionVersions = (definitionId: string) =>
  useQuery(
    orpc.iot.listCalibrationDefinitionVersions.queryOptions({
      input: { definitionId },
    }),
  );
