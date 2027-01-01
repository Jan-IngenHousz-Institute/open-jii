import React, { useState } from "react";
import { View } from "react-native";
import { useCalibrateGate } from "~/features/calibration/hooks/use-calibrate-gate";
import { useSensorRegistration } from "~/features/connection/hooks/use-sensor-registration";
import { useTranslation } from "~/shared/i18n";
import type { Device } from "~/shared/types/device";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

import type { DeviceIdentity } from "@repo/iot";

import { CalibrateSensorSheet } from "./calibrate-sensor-sheet";
import type { CalibrationTarget } from "./calibrate-sensor-sheet";
import { CalibrationCheckFailed } from "./calibration-check-failed";

interface SensorCalibrationActionProps {
  device: Device;
  identity?: DeviceIdentity;
  /** What the row calls the sensor, for the sheet's title. */
  title: string;
}

export function SensorCalibrationAction({ device, identity, title }: SensorCalibrationActionProps) {
  const { t } = useTranslation("calibration");
  const { registration } = useSensorRegistration(device, identity);
  const { gate, isRetrying, retryCheck } = useCalibrateGate(device, identity, registration);
  // The sheet holds the sensor it opened for, so it stays up and says so when the phone goes offline.
  const [calibrating, setCalibrating] = useState<CalibrationTarget | null>(null);
  const isOpen = gate.kind === "open";

  function openCalibrate() {
    if (gate.kind !== "open" || registration.kind === "unknown") return;
    setCalibrating({ device, sensor: gate.device, family: registration.key.family, identity });
  }

  function closeCalibrate() {
    setCalibrating(null);
  }

  function renderNotice() {
    switch (gate.kind) {
      case "offline":
      case "simulated":
      case "ambiguous":
      case "noEditAccess":
      case "beingWritten":
      case "runOpen":
        return (
          <Text className="text-muted-foreground mt-2.5 text-[12px]">
            {t(`action.${gate.kind}`)}
          </Text>
        );
      case "benchReference":
        return (
          <Text className="text-muted-foreground mt-2.5 text-[12px]">
            {t("refusal.BENCH_REFERENCE", { deviceSerial: gate.deviceSerial })}
          </Text>
        );
      case "checkFailed":
        return <CalibrationCheckFailed isRetrying={isRetrying} onRetry={retryCheck} />;
      default:
        return null;
    }
  }

  return (
    <>
      {isOpen ? (
        <View className="mt-2.5 flex-row items-center justify-end">
          <Button
            title={t("action.calibrate")}
            variant="outline"
            size="sm"
            onPress={openCalibrate}
          />
        </View>
      ) : (
        renderNotice()
      )}
      <CalibrateSensorSheet target={calibrating} title={title} onClose={closeCalibrate} />
    </>
  );
}
