import { skipToken, useQuery } from "@tanstack/react-query";
import { screenReads } from "~/features/calibration/domain/screen-reads";
import { orpc } from "~/shared/api/orpc";

/** One run with its readings, and the calibration its approval put in force with every write of it. */
export function useCalibrationReport(runId: string) {
  const run = useQuery(
    orpc.iot.getCalibrationRun.queryOptions({ input: { runId }, refetchOnMount: true }),
  );
  const deviceId = run.data?.deviceId;
  const definitionId = run.data?.definitionId;

  const calibrations = useQuery(
    orpc.iot.listDeviceCalibrations.queryOptions({
      input: deviceId === undefined ? skipToken : { deviceId },
      refetchOnMount: true,
    }),
  );
  const definition = useQuery(
    orpc.iot.getCalibrationDefinition.queryOptions({
      input: definitionId === undefined ? skipToken : { definitionId },
      meta: { suppressToast: true },
    }),
  );

  return {
    run: run.data,
    calibration: calibrations.data?.find((candidate) => candidate.runId === runId),
    definitionName: definition.data?.name,
    // Without the calibrations nothing says whether the run was ever written to the sensor.
    ...screenReads([run, calibrations]),
  };
}
