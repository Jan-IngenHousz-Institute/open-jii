import { orpc } from "@/lib/orpc";
import { parseApiError } from "@/util/apiError";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { isReasonCode } from "@repo/api/shared/errors";

/** What a unit answered about its firmware: null when it named none, undefined before it answers. */
export type UnitFirmware = string | null | undefined;

/** The query string carries text, so the flag is the text the contract reads. */
function firmwareQuery(firmware: UnitFirmware) {
  if (firmware === undefined) return {};
  return firmware === null ? { firmwareUnreported: "true" } : { firmware };
}

/** React Query's own count, kept for failures that are not an answer. */
const RETRIES = 3;

/** A refusal is an answer about this unit; anything else may be a blip worth asking again. */
function shouldAskAgain(failureCount: number, error: unknown) {
  const code = parseApiError(error)?.code;
  const isRefusal = code !== undefined && isReasonCode(code);
  return !isRefusal && failureCount < RETRIES;
}

/**
 * The latest released version whose range holds what the unit reported, or the latest released
 * one before it answers. A unit's answer keeps the version shown so far until the fitting one
 * arrives, so the rig does not drop to nothing in between.
 */
export const useCalibrationVersionForFirmware = (
  definitionId: string | null,
  firmware: UnitFirmware,
  options?: { enabled?: boolean },
) =>
  useQuery(
    orpc.iot.getCalibrationVersionForFirmware.queryOptions({
      input: { definitionId: definitionId ?? "", ...firmwareQuery(firmware) },
      enabled: (options?.enabled ?? true) && definitionId !== null,
      placeholderData: keepPreviousData,
      retry: shouldAskAgain,
    }),
  );
