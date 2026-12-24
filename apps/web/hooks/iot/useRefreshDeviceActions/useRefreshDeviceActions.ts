import { orpc } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

/** Reads the device action record again wherever it shows: a device's own list and its groups'. */
export function useRefreshDeviceActions() {
  const queryClient = useQueryClient();

  return useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.iot.listDeviceActions.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.iot.listIotDeviceGroupLatestActions.key() }),
    ]);
  }, [queryClient]);
}
