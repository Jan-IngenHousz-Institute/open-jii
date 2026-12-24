import { useQuery } from "@tanstack/react-query";
import { orpc } from "~/shared/api/orpc";

/**
 * A sensor's calibration history as the web reads it: the calibration in force and every run
 * on record, newest first, each named by its calibration.
 */
export function useSensorCalibrationHistory(deviceId: string) {
  const sensor = useQuery(orpc.iot.getIotDevice.queryOptions({ input: { deviceId } }));
  const active = useQuery(
    orpc.iot.getActiveDeviceCalibration.queryOptions({ input: { deviceId } }),
  );
  const runs = useQuery(orpc.iot.listDeviceCalibrationRuns.queryOptions({ input: { deviceId } }));
  const definitions = useQuery(
    orpc.iot.listCalibrationDefinitions.queryOptions({
      input: {},
      enabled: runs.data !== undefined,
    }),
  );

  const names = new Map(
    (definitions.data ?? []).map((definition) => [definition.id, definition.name]),
  );

  return {
    sensor: sensor.data,
    active: active.data,
    runs: runs.data,
    names,
    isLoading: sensor.isLoading || active.isLoading || runs.isLoading,
    isError: sensor.isError || active.isError || runs.isError,
  };
}
