import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/** The calibration a run applied, with every write of it; null while the run applied none. */
export const useRunDeviceCalibration = (runId: string) =>
  useQuery(orpc.iot.getRunDeviceCalibration.queryOptions({ input: { runId } }));
