import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

interface CalibrationCheckFailedProps {
  isRetrying: boolean;
  onRetry: () => void;
}

/** The row of a sensor whose operator the phone could not look up, which may yet offer Calibrate. */
export function CalibrationCheckFailed({ isRetrying, onRetry }: CalibrationCheckFailedProps) {
  const { t } = useTranslation(["calibration", "common"]);

  return (
    <View className="mt-2.5 flex-row items-center justify-between gap-3">
      <Text className="text-muted-foreground shrink text-[12px]">
        {t("calibration:action.checkFailed")}
      </Text>
      <Button
        title={t("common:retry")}
        variant="outline"
        size="sm"
        isLoading={isRetrying}
        onPress={onRetry}
      />
    </View>
  );
}
