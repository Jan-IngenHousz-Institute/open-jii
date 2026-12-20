import { orpc } from "@/lib/orpc";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

/**
 * The latest released version whose range holds the firmware, or the latest released one
 * without a firmware. A unit's answer keeps the version shown so far until the fitting one
 * arrives, so the rig does not drop to nothing in between.
 */
export const useCalibrationVersionForFirmware = (
  definitionId: string | null,
  firmware: string | undefined,
  options?: { enabled?: boolean },
) =>
  useQuery(
    orpc.iot.getCalibrationVersionForFirmware.queryOptions({
      input: { definitionId: definitionId ?? "", ...(firmware === undefined ? {} : { firmware }) },
      enabled: (options?.enabled ?? true) && definitionId !== null,
      placeholderData: keepPreviousData,
      // A refusal is an answer about this unit, not a fault worth asking again.
      retry: false,
    }),
  );
