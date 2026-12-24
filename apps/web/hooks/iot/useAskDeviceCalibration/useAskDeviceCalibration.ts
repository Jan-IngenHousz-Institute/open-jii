import { orpc } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import type { DeviceCalibration } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

/** A bench on a dead network goes on without an answer rather than being left waiting. */
const ANSWER_WITHIN_MS = 15_000;

/**
 * Asks the server for one of a device's calibrations as it stands now, whatever the page holds,
 * and gives every reader of the device's calibrations the answer. Asked outside the query, whose
 * fetch waits for a lost network. Resolves to undefined when the device's record has none by the id.
 */
export const useAskDeviceCalibration = () => {
  const queryClient = useQueryClient();

  return useCallback(
    async (deviceId: string, calibrationId: string): Promise<DeviceCalibration | undefined> => {
      const input = { deviceId };
      const calibrations = await orpc.iot.listDeviceCalibrations.call(input, {
        signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      });
      queryClient.setQueryData(orpc.iot.listDeviceCalibrations.queryKey({ input }), calibrations);
      return calibrations.find((calibration) => calibration.id === calibrationId);
    },
    [queryClient],
  );
};
