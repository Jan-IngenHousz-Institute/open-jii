import { useQuery } from "@tanstack/react-query";
import React from "react";
import { ActivityIndicator, Text, View } from "react-native";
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

import { zReportedFirmwareVersion } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { DeviceIdentity } from "@repo/iot";

import { CalibrationRunBody } from "./calibration-run-body";

interface CalibrationRunSetupProps {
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
  const executor = useScannerCommandExecutorStore((s) => s.executors.get(device.id)?.executor);
  const registration = useSensorRegistration(device, identity);
  const firmware = zReportedFirmwareVersion.safeParse(identity?.firmwareVersion);

  const sensor = useQuery(orpc.iot.getIotDevice.queryOptions({ input: { deviceId } }));
  const definition = useQuery(
    orpc.iot.getCalibrationDefinition.queryOptions({ input: { definitionId } }),
  );
  const version = useQuery(
    orpc.iot.getCalibrationVersionForFirmware.queryOptions({
      input: { definitionId, ...(firmware.success ? { firmware: firmware.data } : {}) },
      retry: false,
    }),
  );

  const family =
    identity !== undefined && isRegisterableSensor(identity.family) ? identity.family : undefined;
  // The lookup's key once it has answered, which holds an Ambit's serial asked over INFO.
  const key =
    registration.kind === "registered"
      ? registration.key
      : family === undefined
        ? undefined
        : sensorKey(family, identity?.deviceId?.trim(), connectedAddress(device));
  const isFailed = sensor.isError || definition.isError || version.isError || family === undefined;

  if (isFailed) {
    return (
      <View className="bg-background flex-1 items-center justify-center px-6">
        <Text className="text-error text-center">{t("run.loadFailed")}</Text>
      </View>
    );
  }

  if (sensor.data === undefined || definition.data === undefined || version.data === undefined) {
    return (
      <View className="bg-background flex-1 items-center justify-center">
        <ActivityIndicator size="large" color={themeColors.brand} />
      </View>
    );
  }

  return (
    <CalibrationRunBody
      target={{
        device,
        executor,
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
