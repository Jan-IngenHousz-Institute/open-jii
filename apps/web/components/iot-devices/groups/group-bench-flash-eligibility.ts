import { hasManagedFirmware, isBenchFlashFamily } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";

import type { ResourceCapabilities } from "@repo/api/domains/authorization/capabilities.schema";
import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

/** Why a bench flashes no device of a family, whoever holds it. */
export type FamilyFlashIneligibility = "twoStageUpdater" | "noFirmware" | "notSwitchedOn";

/** Why Flash, or Credentials, does not reach a member that is on this computer. */
export type FlashIneligibility =
  | FamilyFlashIneligibility
  | "onlyAmbyte"
  | "readingAccess"
  | "accessNotRead"
  | "mayNotFlash";

/** The device's read, whose capabilities say what this person may do with it. */
export interface DeviceAccessRead {
  data: { capabilities: Pick<ResourceCapabilities, "canManage"> } | undefined;
  error: unknown;
}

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
 * flash the device. A device they may not open is one they may not flash.
 */
export function flashEligibility(
  deviceType: SensorFamily,
  { data, error }: DeviceAccessRead,
): FlashEligibility {
  const family = familyFlashEligibility(deviceType);
  if (family.kind === "ineligible") {
    return family;
  }

  const isRefused = getOpenAPIError(error)?.status === 403;
  if (isRefused) {
    return { kind: "ineligible", reason: "mayNotFlash" };
  }
  if (data === undefined) {
    return { kind: "ineligible", reason: error === null ? "readingAccess" : "accessNotRead" };
  }
  if (!allowsDeviceAction(data.capabilities, "flashAtBench")) {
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
  read: DeviceAccessRead,
): FlashEligibility {
  if (deviceType !== "ambyte") {
    return { kind: "ineligible", reason: "onlyAmbyte" };
  }

  return flashEligibility(deviceType, read);
}
