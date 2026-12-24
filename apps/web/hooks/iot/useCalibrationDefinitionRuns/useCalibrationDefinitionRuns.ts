import { orpc } from "@/lib/orpc";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

/** One page of a calibration's runs on the devices the reader may see, newest first. */
export const useCalibrationDefinitionRuns = (
  definitionId: string,
  { page, showTestRuns }: { page: number; showTestRuns: boolean },
) =>
  useQuery({
    ...orpc.iot.listCalibrationDefinitionRuns.queryOptions({
      input: { definitionId, page, testRuns: showTestRuns ? "true" : undefined },
    }),
    placeholderData: keepPreviousData,
  });
