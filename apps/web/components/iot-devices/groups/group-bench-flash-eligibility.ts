import { hasManagedFirmware, isBenchFlashFamily } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";

import type { ResourceCapabilities } from "@repo/api/domains/authorization/capabilities.schema";
import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

/** Why Flash does not reach a member that is on this computer. */
export type FlashIneligibility =
  | "twoStageUpdater"
  | "noFirmware"
  | "notSwitchedOn"
  | "readingAccess"
  | "mayNotFlash";

export type FlashEligibility =
  | { kind: "eligible"; family: BenchFlashFamily }
  | { kind: "ineligible"; reason: FlashIneligibility };

/**
 * Whether Flash applies to a member, by the ticket's table: the families JII publishes firmware
 * for, once each is switched on for a bench flash, and only for someone who may flash the device.
 * `capabilities` is undefined until the device has been read.
 */
export function flashEligibility(
  deviceType: SensorFamily,
  capabilities: Pick<ResourceCapabilities, "canManage"> | undefined,
): FlashEligibility {
  if (deviceType === "multispeq") {
    return { kind: "ineligible", reason: "twoStageUpdater" };
  }
  if (!hasManagedFirmware(deviceType)) {
    return { kind: "ineligible", reason: "noFirmware" };
  }
  if (!isBenchFlashFamily(deviceType)) {
    return { kind: "ineligible", reason: "notSwitchedOn" };
  }
  if (capabilities === undefined) {
    return { kind: "ineligible", reason: "readingAccess" };
  }
  if (!allowsDeviceAction(capabilities, "flashAtBench")) {
    return { kind: "ineligible", reason: "mayNotFlash" };
  }

  return { kind: "eligible", family: deviceType };
}
