import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

export const useCalibrationDefinitionRuns = (definitionId: string) =>
  useQuery(orpc.iot.listCalibrationDefinitionRuns.queryOptions({ input: { definitionId } }));
