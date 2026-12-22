import React from "react";
import { Text, View } from "react-native";
import { checkUnit, mayWriteTo } from "~/features/calibration/domain/unit-check";
import type { UnitCheck } from "~/features/calibration/domain/unit-check";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Card } from "~/shared/ui/Card";

import type { DeviceCalibration } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

interface CalibrationWriteConfirmProps {
  calibration: DeviceCalibration;
  /** The device the coefficients belong to, named back to the operator by name and serial. */
  sensor: IotDevice;
  /** What the connected sensor reports itself as. */
  reportedSerial: string | undefined;
  isConnected: boolean;
  onWrite: (calibration: DeviceCalibration) => void;
  onNotNow: () => void;
}

/** A write goes to whatever is connected, so the operator confirms the sensor before it does. */
export function CalibrationWriteConfirm({
  calibration,
  sensor,
  reportedSerial,
  isConnected,
  onWrite,
  onNotNow,
}: CalibrationWriteConfirmProps) {
  const { t } = useTranslation("calibration");
  const unit = checkUnit(reportedSerial, sensor.serialNumber, sensor.deviceType);
  const canWrite = isConnected && mayWriteTo(unit);

  function write() {
    onWrite(calibration);
  }

  function unitSentence(check: UnitCheck): string {
    switch (check.kind) {
      case "match":
        return t("confirm.reports", { serial: check.reported });
      case "mismatch":
        return t("confirm.mismatch", { reported: check.reported, registered: check.registered });
      case "uncomparable":
        return t("confirm.uncomparable");
      case "unnamed":
        return t("confirm.unnamed");
    }
  }

  return (
    <Card className="gap-3">
      <Text className="text-on-surface text-[16px] font-bold">
        {t("confirm.title", { name: sensor.name ?? sensor.serialNumber })}
      </Text>
      <Text className="text-on-surface font-mono text-[13px]">
        {t("confirm.registeredAs", { serial: sensor.serialNumber })}
      </Text>
      <Text
        className={unit.kind === "match" ? "text-on-surface text-[13px]" : "text-error text-[13px]"}
      >
        {unitSentence(unit)}
      </Text>
      {isConnected ? null : <Text className="text-error text-[13px]">{t("run.sensorGone")}</Text>}
      <Text className="text-muted-body text-[12px]">{t("confirm.body")}</Text>
      <View className="gap-2">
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
