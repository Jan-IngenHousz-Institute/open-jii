import { skipToken, useQuery } from "@tanstack/react-query";
import { screenReads } from "~/features/calibration/domain/screen-reads";
import { orpc } from "~/shared/api/orpc";

/** One run with its readings, and the calibration its approval put in force with every write of it. */
export function useCalibrationReport(runId: string) {
  const run = useQuery(
    orpc.iot.getCalibrationRun.queryOptions({ input: { runId }, refetchOnMount: true }),
  );
  const definitionId = run.data?.definitionId;

  const calibration = useQuery(
    orpc.iot.getRunDeviceCalibration.queryOptions({ input: { runId }, refetchOnMount: true }),
  );
  const definition = useQuery(
    orpc.iot.getCalibrationDefinition.queryOptions({
      input: definitionId === undefined ? skipToken : { definitionId },
      meta: { suppressToast: true },
    }),
  );

  return {
    run: run.data,
    // Null once the read says the run was never approved.
    calibration: calibration.data ?? undefined,
    definitionName: definition.data?.name,
    // Without the calibration nothing says whether the run was ever written to the sensor.
    ...screenReads([run, calibration]),
  };
}
