import { skipToken, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  isRegisterableSensor,
  sensorKey,
  sensorRegistration,
} from "~/features/connection/domain/sensor-registration";
import type {
  SensorKey,
  SensorRegistration,
} from "~/features/connection/domain/sensor-registration";
import { connectedAddress } from "~/features/connection/services/device-connection-manager/device-connection";
import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import { useSensorChoiceStore } from "~/features/connection/stores/use-sensor-choice-store";
import { orpc } from "~/shared/api/orpc";
import type { Device } from "~/shared/types/device";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";

import type { DeviceIdentity } from "@repo/iot";
import { canReadSerialOverInfo } from "@repo/iot";

function lookupInput(key: SensorKey) {
  return {
    deviceType: key.family,
    serialNumber: key.kind === "serial" ? key.serial : key.addressPart,
  };
}

interface SensorRegistrationState {
  registration: SensorRegistration;
  /** Whether a failed lookup is being asked again, while the row still says it failed. */
  isRetrying: boolean;
  retryLookup: () => void;
}

/**
 * Whether a connected sensor is registered, asked of the lookup by family and serial; the phone
 * never reads the device list. Where the lookup cannot tell which device a sensor is, the
 * operator's choice does. An Ambit that named no serial is asked over INFO, as Write to device
 * asks it.
 */
export function useSensorRegistration(
  device: Device,
  identity: DeviceIdentity | undefined,
): SensorRegistrationState {
  const family =
    identity !== undefined && isRegisterableSensor(identity.family) ? identity.family : undefined;
  const reportedSerial = identity?.deviceId?.trim();
  const hasReportedSerial = reportedSerial !== undefined && reportedSerial.length > 0;
  const executor = useScannerCommandExecutorStore((s) => s.executors.get(device.id)?.executor);

  const asksOverInfo = family !== undefined && !hasReportedSerial && canReadSerialOverInfo(family);
  const infoExecutor = asksOverInfo ? executor : undefined;
  const serialOverInfo = useQuery({
    // No key while nothing is connected: another Ambit may come back on the same port.
    queryKey: ["sensor-serial-over-info", infoExecutor === undefined ? null : device.id],
    queryFn:
      infoExecutor === undefined
        ? skipToken
        : async () => (await infoExecutor.readSerialOverInfo()) ?? null,
    networkMode: "always",
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

  const serial = hasReportedSerial ? reportedSerial : (serialOverInfo.data ?? undefined);
  const key =
    family === undefined ? undefined : sensorKey(family, serial, connectedAddress(device));
  const chosenDeviceId = useSensorChoiceStore((s) =>
    key?.kind === "serial" ? s.chosen[key.serial] : undefined,
  );
  const { data: online } = useIsOnline();
  const isOnline = online === true;
  const lookup = useQuery(
    orpc.iot.lookupIotDevice.queryOptions({
      input: key === undefined ? skipToken : lookupInput(key),
      enabled: isOnline,
      retry: false,
      meta: { suppressToast: true },
      // Someone else may register or delete the sensor meanwhile, so a reopened sheet asks again.
      refetchOnMount: true,
    }),
  );

  const [isRetrying, setIsRetrying] = useState(false);

  function retryLookup() {
    setIsRetrying(true);
    void lookup.refetch().finally(() => setIsRetrying(false));
  }

  // A request sent again forgets how the last one ended.
  const hasFailed = isRetrying || lookup.isError;
  return {
    registration: sensorRegistration(key, lookup.data, isOnline, chosenDeviceId, hasFailed),
    isRetrying,
    retryLookup,
  };
}
