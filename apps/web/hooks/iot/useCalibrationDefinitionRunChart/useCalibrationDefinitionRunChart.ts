import { orpc } from "@/lib/orpc";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

/** The newest runs of a calibration on the devices the reader may see, as points to plot. */
export const useCalibrationDefinitionRunChart = (
  definitionId: string,
  { showTestRuns }: { showTestRuns: boolean },
) =>
  useQuery({
    ...orpc.iot.getCalibrationDefinitionRunChart.queryOptions({
      input: { definitionId, testRuns: showTestRuns ? "true" : undefined },
    }),
    placeholderData: keepPreviousData,
  });
