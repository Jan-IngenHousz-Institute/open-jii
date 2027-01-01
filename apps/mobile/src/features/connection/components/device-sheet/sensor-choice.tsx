import React, { useState } from "react";
import { View } from "react-native";
import type { SensorRegistration } from "~/features/connection/domain/sensor-registration";
import { useSensorChoiceStore } from "~/features/connection/stores/use-sensor-choice-store";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import { ChooseSensorSheet } from "./choose-sensor-sheet";

interface SensorChoiceProps {
  registration: Extract<SensorRegistration, { kind: "mayBeRegistered" }>;
  /** What the row calls the sensor, for the sheet's title. */
  title: string;
  onRegister: () => void;
}

/** A sensor only the operator can tell from the devices it may be, or from one nobody registered. */
export function SensorChoice({ registration, title, onRegister }: SensorChoiceProps) {
  const { t } = useTranslation("connection");
  const choose = useSensorChoiceStore((s) => s.choose);
  const forget = useSensorChoiceStore((s) => s.forget);
  const [isChoosing, setIsChoosing] = useState(false);
  const { key, candidates, chosen } = registration;

  function openCandidates() {
    setIsChoosing(true);
  }

  function closeCandidates() {
    setIsChoosing(false);
  }

  function chooseDevice(device: IotDevice) {
    choose(key.serial, device.id);
    closeCandidates();
  }

  function undoChoice() {
    forget(key.serial);
  }

  return (
    <View className="mt-2.5 gap-2">
      <Text className="text-muted-foreground text-[12px]">
        {chosen === null
          ? t("registerSensor.mayBeRegistered")
          : t("registerSensor.chosen", {
              name: chosen.name ?? chosen.serialNumber,
              serial: chosen.serialNumber,
            })}
      </Text>
      <View className="flex-row justify-end gap-2">
        {chosen === null ? (
          <>
            <Button
              title={t("registerSensor.choose")}
              variant="outline"
              size="sm"
              onPress={openCandidates}
            />
            <Button
              title={t("registerSensor.register")}
              variant="primary"
              size="sm"
              onPress={onRegister}
            />
          </>
        ) : (
          <Button
            title={t("registerSensor.undoChoice")}
            variant="ghost"
            size="sm"
            onPress={undoChoice}
          />
        )}
      </View>
      <ChooseSensorSheet
        isOpen={isChoosing}
        title={title}
        reportedSerial={key.serial}
        candidates={candidates}
        onChoose={chooseDevice}
        onClose={closeCandidates}
      />
    </View>
  );
}
