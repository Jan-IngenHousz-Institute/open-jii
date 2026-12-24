import { useQuery } from "@tanstack/react-query";
import { screenReads } from "~/features/calibration/domain/screen-reads";
import { orpc } from "~/shared/api/orpc";

/**
 * A sensor's calibration history as the web reads it: the calibration in force and every run
 * on record, newest first, each named by its calibration. Runs and approvals happen elsewhere
 * too, so each opening asks again, showing what is cached until the answer.
 */
export function useSensorCalibrationHistory(deviceId: string) {
  const sensor = useQuery(
    orpc.iot.getIotDevice.queryOptions({ input: { deviceId }, refetchOnMount: true }),
  );
  const active = useQuery(
    orpc.iot.getActiveDeviceCalibration.queryOptions({ input: { deviceId }, refetchOnMount: true }),
  );
  const runs = useQuery(
    orpc.iot.listDeviceCalibrationRuns.queryOptions({ input: { deviceId }, refetchOnMount: true }),
  );
  const definitions = useQuery(
    orpc.iot.listCalibrationDefinitions.queryOptions({
      input: {},
      enabled: runs.data !== undefined,
      refetchOnMount: true,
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
    ...screenReads([sensor, active, runs]),
  };
}
