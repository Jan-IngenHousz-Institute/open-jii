import { skipToken, useQuery } from "@tanstack/react-query";
import { calibrateGate } from "~/features/calibration/domain/calibrate-gate";
import type { CalibrateGate } from "~/features/calibration/domain/calibrate-gate";
import { isRegisterableSensor } from "~/features/connection/domain/sensor-registration";
import type { SensorRegistration } from "~/features/connection/domain/sensor-registration";
import { calibratesOver } from "~/features/connection/services/device-connection-manager/device-connection";
import { orpc } from "~/shared/api/orpc";
import type { Device } from "~/shared/types/device";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";

import type { DeviceIdentity } from "@repo/iot";

/** Whether a connected sensor's row offers Calibrate, and what it says instead when it cannot. */
export function useCalibrateGate(
  device: Device,
  identity: DeviceIdentity | undefined,
  registration: SensorRegistration,
): CalibrateGate {
  const { data: online } = useIsOnline();
  const isOnline = online === true;
  const registeredId = registration.kind === "registered" ? registration.device?.id : undefined;

  const detail = useQuery(
    orpc.iot.getIotDevice.queryOptions({
      input: registeredId === undefined ? skipToken : { deviceId: registeredId },
      enabled: isOnline,
      retry: false,
      meta: { suppressToast: true },
    }),
  );

  return calibrateGate({
    isSensor: identity !== undefined && isRegisterableSensor(identity.family),
    registration,
    isOnline,
    calibratesOverTransport: calibratesOver(device),
    canManage: detail.data?.capabilities.canManage,
  });
}
