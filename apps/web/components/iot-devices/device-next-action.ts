import { zBrokerlessDeviceType } from "@repo/api/domains/iot/iot.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

/**
 * The one next step a device's setup is waiting on, or null when it is fully
 * set up. Computed purely from data every surface already holds; there is no
 * stored lifecycle state to drift out of sync.
 *
 * Both steps run over the broker, so a family that holds no credentials never
 * has one.
 */
export type DeviceNextAction = "issueCredentials" | "onboard" | null;

/**
 * A phone signs in through the app, and a MiniPAR, an Ambit and a MultispeQ never
 * connect to the broker, so none of them is issued a certificate.
 */
export function familyHoldsCredentials(deviceType: IotDevice["deviceType"]): boolean {
  const isBrokerless = zBrokerlessDeviceType.safeParse(deviceType).success;
  return deviceType !== "mobile" && !isBrokerless;
}

/** No live certificate, so nothing else about the device can proceed. */
export function deviceNeedsCredentials(device: Pick<IotDevice, "status" | "deviceType">): boolean {
  return (
    familyHoldsCredentials(device.deviceType) &&
    (device.status === "registered" || device.status === "revoked")
  );
}

/** `boundExperimentCount` is null while unknown; the chip claims nothing then. */
export function deviceNextAction(
  device: Pick<IotDevice, "status" | "deviceType">,
  boundExperimentCount: number | null,
): DeviceNextAction {
  if (!familyHoldsCredentials(device.deviceType) || device.status === "retired") {
    return null;
  }
  if (deviceNeedsCredentials(device)) {
    return "issueCredentials";
  }
  if (boundExperimentCount === 0) {
    return "onboard";
  }
  return null;
}
