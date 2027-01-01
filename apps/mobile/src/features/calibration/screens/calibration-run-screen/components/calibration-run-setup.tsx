import { useQuery } from "@tanstack/react-query";
import React from "react";
import { ActivityIndicator } from "react-native";
import { versionQuery } from "~/features/calibration/domain/calibration-offer";
import { runConnection } from "~/features/calibration/domain/run-connection";
import {
  isRegisterableSensor,
  reportedSerialOf,
  sensorKey,
} from "~/features/connection/domain/sensor-registration";
import { useSensorRegistration } from "~/features/connection/hooks/use-sensor-registration";
import { connectedAddress } from "~/features/connection/services/device-connection-manager/device-connection";
import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import { orpc } from "~/shared/api/orpc";
import { useTranslation } from "~/shared/i18n";
import type { Device } from "~/shared/types/device";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { zReportedFirmwareVersion } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { DeviceIdentity } from "@repo/iot";

import { CalibrationRunBody } from "./calibration-run-body";
import { CalibrationRunNotice } from "./calibration-run-notice";

interface CalibrationRunSetupProps {
  /** The connection the run started on, and what its sensor reported then. */
  device: Device;
  identity: DeviceIdentity | undefined;
  deviceId: string;
  definitionId: string;
}

/** Loads what a run is built from: the device on record, and the version fitting the sensor's firmware. */
export function CalibrationRunSetup({
  device,
  identity,
  deviceId,
  definitionId,
}: CalibrationRunSetupProps) {
  const { t } = useTranslation("calibration");
  const themeColors = useThemeColors();
  const connection = useScannerCommandExecutorStore((s) =>
    runConnection(s.executors, device, identity),
  );
  const connectedDevice = connection?.device ?? device;
  const { registration } = useSensorRegistration(connectedDevice, identity);
  const firmware = zReportedFirmwareVersion.safeParse(identity?.firmwareVersion);

  const sensor = useQuery(orpc.iot.getIotDevice.queryOptions({ input: { deviceId } }));
  const definition = useQuery(
    orpc.iot.getCalibrationDefinition.queryOptions({ input: { definitionId } }),
  );
  const version = useQuery(
    orpc.iot.getCalibrationVersionForFirmware.queryOptions({
      input: versionQuery(definitionId, firmware.success ? firmware.data : undefined),
      retry: false,
      // Start holds the version it finds, so one kept from an earlier run must never be here.
      gcTime: 0,
    }),
  );

  const family =
    identity !== undefined && isRegisterableSensor(identity.family) ? identity.family : undefined;
  // The lookup's key once it has answered, which holds an Ambit's serial asked over INFO.
  const key =
    registration.kind !== "unknown"
      ? registration.key
      : family === undefined
        ? undefined
        : sensorKey(family, identity?.deviceId?.trim(), connectedAddress(connectedDevice));
  // Only a query that never answered fails the screen: a refetch that fails keeps its data, and
  // a run in progress must not lose its screen to it.
  const isFailed =
    (sensor.data === undefined && sensor.isError) ||
    (definition.data === undefined && definition.isError) ||
    (version.data === undefined && version.isError) ||
    family === undefined;

  if (isFailed) {
    return (
      <CalibrationRunNotice>
        <Text className="text-destructive text-center">{t("run.loadFailed")}</Text>
      </CalibrationRunNotice>
    );
  }

  if (sensor.data === undefined || definition.data === undefined || version.data === undefined) {
    return (
      <CalibrationRunNotice>
        <ActivityIndicator size="large" color={themeColors.primary} />
      </CalibrationRunNotice>
    );
  }

  return (
    <CalibrationRunBody
      target={{
        device: connectedDevice,
        executor: connection?.executor,
        identity,
        sensor: sensor.data,
        family,
        definitionId,
        version: version.data,
        reportedSerial: key === undefined ? undefined : reportedSerialOf(key),
      }}
      definitionName={definition.data.name}
    />
  );
}
