import { orpc } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import type { DeviceCalibration } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

/** A bench on a dead network goes on without an answer rather than being left waiting. */
const ANSWER_WITHIN_MS = 15_000;

/**
 * Asks the server for the calibration a run applied as it stands now, whatever the page holds, and
 * gives every reader of it the answer. Asked outside the query, whose fetch waits for a lost
 * network. Resolves to null while the run applied none.
 */
export const useAskDeviceCalibration = () => {
  const queryClient = useQueryClient();

  return useCallback(
    async (runId: string): Promise<DeviceCalibration | null> => {
      const input = { runId };
      const calibration = await orpc.iot.getRunDeviceCalibration.call(input, {
        signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      });
      queryClient.setQueryData(orpc.iot.getRunDeviceCalibration.queryKey({ input }), calibration);
      return calibration;
    },
    [queryClient],
  );
};
