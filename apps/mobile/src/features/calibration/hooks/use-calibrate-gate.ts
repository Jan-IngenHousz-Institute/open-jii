import { skipToken, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { calibrateGate } from "~/features/calibration/domain/calibrate-gate";
import type { CalibrateGate } from "~/features/calibration/domain/calibrate-gate";
import { offerQuery, reportedFirmware } from "~/features/calibration/domain/calibration-offer";
import { calibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import { useOpenRunStore } from "~/features/calibration/stores/use-open-run-store";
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

interface CheckAnswer {
  data: unknown;
  error: Error | null;
}

function isForbidden({ error }: CheckAnswer): boolean {
  return error !== null && calibrationRefusal(error).kind === "forbidden";
}

function isUnanswered(check: CheckAnswer): boolean {
  return check.data === undefined && check.error !== null && !isForbidden(check);
}

/** On once a calibration route answered, off once it refused the account, unknown before either. */
function calibrationSwitch(probe: CheckAnswer): boolean | undefined {
  // A refusal is newer than the answer it leaves cached.
  if (isForbidden(probe)) return false;
  return probe.data === undefined ? undefined : true;
}

interface CalibrateGateState {
  gate: CalibrateGate;
  /** Whether the check that failed is being asked again, while the row still says it failed. */
  isRetrying: boolean;
  retryCheck: () => void;
}

/** Whether a connected sensor's row offers Calibrate, and what it says instead when it cannot. */
export function useCalibrateGate(
  device: Device,
  identity: DeviceIdentity | undefined,
  registration: SensorRegistration,
): CalibrateGateState {
  const { data: online } = useIsOnline();
  const isOnline = online === true;
  const registeredId = deviceOfSensor(registration)?.id;
  const family =
    identity !== undefined && isRegisterableSensor(identity.family) ? identity.family : undefined;

  // The question the calibrate sheet asks, so its answer is cached by the time the sheet opens.
  const probe = useQuery(
    orpc.iot.listCalibrationDefinitions.queryOptions({
      input: family === undefined ? skipToken : offerQuery(family, reportedFirmware(identity)),
      enabled: isOnline,
      retry: false,
      meta: { suppressToast: true },
      refetchOnMount: true,
    }),
  );

  const detail = useQuery(
    orpc.iot.getIotDevice.queryOptions({
      input: registeredId === undefined ? skipToken : { deviceId: registeredId },
      enabled: isOnline,
      retry: false,
      meta: { suppressToast: true },
      refetchOnMount: true,
    }),
  );

  const isAnyRunOpen = useOpenRunStore((s) => s.runs.size > 0);
  const isBeingWritten = useSensorWriteStore(
    (s) => registeredId !== undefined && s.writing.has(registeredId),
  );

  const [isRetrying, setIsRetrying] = useState(false);

  function retryCheck() {
    const failed = [probe, detail].filter(isUnanswered);
    setIsRetrying(true);
    void Promise.all(failed.map((check) => check.refetch())).finally(() => setIsRetrying(false));
  }

  const gate = calibrateGate({
    isSensor: family !== undefined,
    registration,
    isOnline,
    calibratesOverTransport: calibratesOver(device),
    canManage: isForbidden(detail) ? false : detail.data?.capabilities.canManage,
    isBenchReference: detail.data !== undefined && detail.data.benchReferenceAt !== null,
    isCalibrationOn: calibrationSwitch(probe),
    // A request sent again forgets how the last one ended.
    hasCheckFailed: isRetrying || isUnanswered(probe) || isUnanswered(detail),
    isBeingWritten,
    isRunOpen: isAnyRunOpen,
  });

  return { gate, isRetrying, retryCheck };
}
