import { skipToken, useQuery } from "@tanstack/react-query";
import { calibrateGate } from "~/features/calibration/domain/calibrate-gate";
import type { CalibrateGate } from "~/features/calibration/domain/calibrate-gate";
import { calibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import { isRunOpen } from "~/features/calibration/domain/calibration-session";
import { useCalibrationSessionStore } from "~/features/calibration/stores/use-calibration-session-store";
import { useSensorWriteStore } from "~/features/calibration/stores/use-sensor-write-store";
import {
  deviceOfSensor,
  isRegisterableSensor,
} from "~/features/connection/domain/sensor-registration";
import type { SensorRegistration } from "~/features/connection/domain/sensor-registration";
import { calibratesOver } from "~/features/connection/services/device-connection-manager/device-connection";
import { orpc } from "~/shared/api/orpc";
import type { Device } from "~/shared/types/device";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";

import type { DeviceIdentity } from "@repo/iot";

/** On once a calibration route answered, off once it refused the account, unknown before either. */
function calibrationSwitch(hasAnswered: boolean, error: Error | null): boolean | undefined {
  // A refusal is newer than the answer it leaves cached.
  if (error !== null && calibrationRefusal(error).kind === "forbidden") return false;
  return hasAnswered ? true : undefined;
}

/** Whether a connected sensor's row offers Calibrate, and what it says instead when it cannot. */
export function useCalibrateGate(
  device: Device,
  identity: DeviceIdentity | undefined,
  registration: SensorRegistration,
): CalibrateGate {
  const { data: online } = useIsOnline();
  const isOnline = online === true;
  const registeredId = deviceOfSensor(registration)?.id;
  const family =
    identity !== undefined && isRegisterableSensor(identity.family) ? identity.family : undefined;

  // The list the calibrate sheet opens with, so its answer is cached by the time the sheet asks.
  const probe = useQuery(
    orpc.iot.listCalibrationDefinitions.queryOptions({
      input: family === undefined ? skipToken : { family, released: "true" },
      enabled: isOnline,
      retry: false,
      meta: { suppressToast: true },
      refetchOnMount: true,
    }),
  );
  const isCalibrationOn = calibrationSwitch(probe.data !== undefined, probe.error);

  const detail = useQuery(
    orpc.iot.getIotDevice.queryOptions({
      input: registeredId === undefined ? skipToken : { deviceId: registeredId },
      enabled: isOnline,
      retry: false,
      meta: { suppressToast: true },
      refetchOnMount: true,
    }),
  );

  const isAnyRunOpen = useCalibrationSessionStore(isRunOpen);
  const isBeingWritten = useSensorWriteStore(
    (s) => registeredId !== undefined && s.writing.has(registeredId),
  );

  return calibrateGate({
    isSensor: family !== undefined,
    registration,
    isOnline,
    calibratesOverTransport: calibratesOver(device),
    canManage: detail.data?.capabilities.canManage,
    isCalibrationOn,
    isBeingWritten,
    isRunOpen: isAnyRunOpen,
  });
}
