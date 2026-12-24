import { orpc } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import type { CalibrationDefinitionDetail } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

/** A bench on a dead network is told so rather than left waiting. */
const ANSWER_WITHIN_MS = 15_000;

/**
 * Asks the server for a calibration as it stands now, whatever the page holds, and gives every
 * reader the answer. Asked outside the query, whose fetch waits for a lost network and whose
 * failure would mark the copy on the page as failed.
 */
export const useAskCalibrationDefinition = () => {
  const queryClient = useQueryClient();

  return useCallback(
    async (definitionId: string): Promise<CalibrationDefinitionDetail> => {
      const input = { definitionId };
      const definition = await orpc.iot.getCalibrationDefinition.call(input, {
        signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      });
      queryClient.setQueryData(orpc.iot.getCalibrationDefinition.queryKey({ input }), definition);
      return definition;
    },
    [queryClient],
  );
};
