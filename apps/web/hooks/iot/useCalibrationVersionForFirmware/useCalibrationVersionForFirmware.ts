import { orpc } from "@/lib/orpc";
import { parseApiError } from "@/util/apiError";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { isReasonCode } from "@repo/api/shared/errors";

/** React Query's own count, kept for failures that are not an answer. */
const RETRIES = 3;

/** A refusal is an answer about this unit; anything else may be a blip worth asking again. */
function shouldAskAgain(failureCount: number, error: unknown) {
  const code = parseApiError(error)?.code;
  const isRefusal = code !== undefined && isReasonCode(code);
  return !isRefusal && failureCount < RETRIES;
}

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
      retry: shouldAskAgain,
    }),
  );
