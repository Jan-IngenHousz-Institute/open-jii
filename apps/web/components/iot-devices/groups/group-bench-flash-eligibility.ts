import { hasManagedFirmware, isBenchFlashFamily } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";

import type { ResourceCapabilities } from "@repo/api/domains/authorization/capabilities.schema";
import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

/** Why a bench flashes no device of a family, whoever holds it. */
export type FamilyFlashIneligibility = "twoStageUpdater" | "noFirmware" | "notSwitchedOn";

/** Why Flash, or Credentials, does not reach a member that is on this computer. */
export type FlashIneligibility =
  | FamilyFlashIneligibility
  | "onlyAmbyte"
  | "readingAccess"
  | "mayNotFlash";

export type FamilyFlashEligibility =
  | { kind: "eligible"; family: BenchFlashFamily }
  | { kind: "ineligible"; reason: FamilyFlashIneligibility };

export type FlashEligibility =
  | { kind: "eligible"; family: BenchFlashFamily }
  | { kind: "ineligible"; reason: FlashIneligibility };

/** Whether a bench flashes a family at all: the families JII publishes firmware for, once switched on. */
export function familyFlashEligibility(deviceType: SensorFamily): FamilyFlashEligibility {
  if (deviceType === "multispeq") {
    return { kind: "ineligible", reason: "twoStageUpdater" };
  }
  if (!hasManagedFirmware(deviceType)) {
    return { kind: "ineligible", reason: "noFirmware" };
  }
  if (!isBenchFlashFamily(deviceType)) {
    return { kind: "ineligible", reason: "notSwitchedOn" };
  }

  return { kind: "eligible", family: deviceType };
}

/**
 * Whether Flash applies to a member: its family's eligibility, and only for someone who may
 * flash the device. `capabilities` is undefined until the device has been read.
 */
export function flashEligibility(
  deviceType: SensorFamily,
  capabilities: Pick<ResourceCapabilities, "canManage"> | undefined,
): FlashEligibility {
  const family = familyFlashEligibility(deviceType);
  if (family.kind === "ineligible") {
    return family;
  }
  if (capabilities === undefined) {
    return { kind: "ineligible", reason: "readingAccess" };
  }
  if (!allowsDeviceAction(capabilities, "flashAtBench")) {
    return { kind: "ineligible", reason: "mayNotFlash" };
  }

  return family;
}

/**
 * Whether Credentials applies to a member: an Ambyte only, whose settings image goes on with a
 * bench flash, so it needs what a flash needs.
 */
export function credentialsEligibility(
  deviceType: SensorFamily,
  capabilities: Pick<ResourceCapabilities, "canManage"> | undefined,
): FlashEligibility {
  if (deviceType !== "ambyte") {
    return { kind: "ineligible", reason: "onlyAmbyte" };
  }

  return flashEligibility(deviceType, capabilities);
}
