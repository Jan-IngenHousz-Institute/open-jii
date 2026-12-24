import type { QueryUtils } from "@/lib/orpc";

import type { FirmwareFamily } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

/** The server has no release repository set for the family, which asking again does not change. */
export function hasNoReleaseRepository(error: unknown): boolean {
  return getOpenAPIError(error)?.status === 404;
}

/** A family's releases query, built the same way for the hook and for a sitting that may read none. */
export function iotFirmwareReleasesQuery(utils: QueryUtils, family: FirmwareFamily) {
  return utils.iot.listIotFirmwareReleases.queryOptions({
    input: { family },
    retry: (failureCount, error) => !hasNoReleaseRepository(error) && failureCount < 2,
  });
}
