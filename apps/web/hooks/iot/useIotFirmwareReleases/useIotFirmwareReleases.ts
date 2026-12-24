import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

import type { FirmwareFamily } from "@repo/api/domains/iot/firmware/iot-firmware.schema";

import { iotFirmwareReleasesQuery } from "./iot-firmware-releases-query";

/**
 * Published firmware releases for a family, as the platform sees them.
 * `enabled` lets a caller hold the request until it knows the device's family.
 */
export const useIotFirmwareReleases = (family: FirmwareFamily, options?: { enabled?: boolean }) =>
  useQuery({
    ...iotFirmwareReleasesQuery(orpc, family),
    enabled: options?.enabled ?? true,
  });
