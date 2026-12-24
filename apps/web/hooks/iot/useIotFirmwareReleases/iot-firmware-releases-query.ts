import type { QueryUtils } from "@/lib/orpc";
import { parseApiError } from "@/util/apiError";

import type { FirmwareFamily } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

const REPOSITORY_NOT_SET = "NOT_FOUND";

/**
 * The server has no release repository set for the family, which asking again does not change.
 * A read of GitHub that failed is a 404 too, under a code of its own.
 */
export function hasNoReleaseRepository(error: unknown): boolean {
  const isNotFound = getOpenAPIError(error)?.status === 404;
  return isNotFound && parseApiError(error)?.code === REPOSITORY_NOT_SET;
}

/** A family's releases query, built the same way for the hook and for a sitting that may read none. */
export function iotFirmwareReleasesQuery(utils: QueryUtils, family: FirmwareFamily) {
  return utils.iot.listIotFirmwareReleases.queryOptions({
    input: { family },
    retry: (failureCount, error) => !hasNoReleaseRepository(error) && failureCount < 2,
  });
}
