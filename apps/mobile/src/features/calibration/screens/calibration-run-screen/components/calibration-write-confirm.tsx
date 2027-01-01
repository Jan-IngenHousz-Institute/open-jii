import React from "react";
import { View } from "react-native";
import type { WriteObstacle } from "~/features/calibration/domain/calibration-session";
import type { RegisterableSensor } from "~/features/connection/domain/sensor-registration";
import { useDeviceSheetStore } from "~/features/connection/stores/use-device-sheet-store";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Card } from "~/shared/ui/Card";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

import type { DeviceCalibration } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { blocksInForce } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { identifyUnit } from "@repo/api/domains/iot/iot.schema";
import type { IotDevice, UnitIdentity } from "@repo/api/domains/iot/iot.schema";
import { canWriteCalibration } from "@repo/iot";

interface CalibrationWriteConfirmProps {
  calibration: DeviceCalibration;
  /** The device the coefficients belong to, named back to the operator by name and serial. */
  sensor: IotDevice;
  family: RegisterableSensor;
  /** What the connected sensor reports itself as. */
  reportedSerial: string | undefined;
  isConnected: boolean;
  /** Why the write asked for last did not start, or null when none was. */
  obstacle: WriteObstacle | null;
  onWrite: (calibration: DeviceCalibration) => void;
  onNotNow: () => void;
}

/** A write goes to whatever is connected, so the operator confirms the sensor before it does. */
export function CalibrationWriteConfirm({
  calibration,
  sensor,
  family,
  reportedSerial,
  isConnected,
  obstacle,
  onWrite,
  onNotNow,
}: CalibrationWriteConfirmProps) {
  const { t } = useTranslation("calibration");
  const openDeviceSheet = useDeviceSheetStore((s) => s.open);
  const unit = identifyUnit(reportedSerial, sensor.serialNumber, sensor.deviceType);
  const isUnitMatched = unit.kind === "match";
  // Only a unit that is plainly another one is refused; the operator confirms the rest by name.
  const canWrite = isConnected && unit.kind !== "mismatch";
  // Blocks no writer covers stay on record, as on the web, rather than logging a write of nothing.
  const isWritable = canWriteCalibration(family, blocksInForce(calibration));
  const replaced = Object.keys(calibration.blocks).filter(
    (name) => calibration.blockSupersededAt[name] !== null,
  );

  function write() {
    onWrite(calibration);
  }

  function unitSentence(identity: UnitIdentity): string {
    switch (identity.kind) {
      case "reported":
      case "match":
        return t("confirm.reports", { serial: identity.serial });
      case "mismatch":
        return t("confirm.mismatch", {
          reported: identity.reported,
          registered: identity.expected,
        });
      case "uncomparable":
        return t("confirm.uncomparable");
      case "unnamed":
        return t("confirm.unnamed");
    }
  }

  function obstacleSentence(reason: WriteObstacle): string {
    switch (reason.kind) {
      case "disconnected":
        return t("confirm.notStartedDisconnected");
      case "failed":
        return t("confirm.notStarted", { message: reason.message });
    }
  }

  if (!isWritable) {
    return (
      <Card className="gap-3">
        <Text className="text-foreground text-[16px] font-bold">
          {t("confirm.recordOnlyTitle")}
        </Text>
        <Text className="text-muted-foreground text-[13px]">{t("confirm.recordOnly")}</Text>
        <Button title={t("confirm.done")} variant="primary" onPress={onNotNow} />
      </Card>
    );
  }

  return (
    <Card className="gap-3">
      <Text className="text-foreground text-[16px] font-bold">
        {t("confirm.title", { name: sensor.name ?? sensor.serialNumber })}
      </Text>
      {obstacle === null ? null : (
        <Text className="text-destructive text-[13px]">{obstacleSentence(obstacle)}</Text>
      )}
      <Text className="text-foreground font-mono text-[13px]">
        {t("confirm.registeredAs", { serial: sensor.serialNumber })}
      </Text>
      {isConnected ? (
        <Text className={cn("text-[13px]", isUnitMatched ? "text-foreground" : "text-destructive")}>
          {unitSentence(unit)}
        </Text>
      ) : (
        <Text className="text-destructive text-[13px]">{t("run.sensorGone")}</Text>
      )}
      {replaced.length === 0 ? null : (
        <Text className="text-foreground text-[13px]">
          {t("confirm.replaced", { count: replaced.length, blocks: replaced.join(", ") })}
        </Text>
      )}
      <Text className="text-muted-foreground text-[12px]">{t("confirm.body")}</Text>
      <View className="gap-2">
        {isConnected ? null : (
          <Button title={t("confirm.openDevices")} variant="outline" onPress={openDeviceSheet} />
        )}
        <Button
          title={t("confirm.write")}
          variant="primary"
          onPress={write}
          isDisabled={!canWrite}
        />
        <Button title={t("confirm.notNow")} variant="ghost" onPress={onNotNow} />
      </View>
    </Card>
  );
}
