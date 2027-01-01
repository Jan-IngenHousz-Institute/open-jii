import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

interface CalibrationStartProps {
  isOnline: boolean;
  onStart: () => void;
}

/** Offline is said before any run starts, since the phone captures no run it could not record. */
export function CalibrationStart({ isOnline, onStart }: CalibrationStartProps) {
  const { t } = useTranslation("calibration");

  return (
    <View className="gap-4">
      <Text className="text-foreground text-[14px]">{t("run.startHint")}</Text>
      {isOnline ? null : <Text className="text-destructive text-[13px]">{t("run.offline")}</Text>}
      <Button title={t("run.start")} variant="primary" onPress={onStart} isDisabled={!isOnline} />
    </View>
  );
}
