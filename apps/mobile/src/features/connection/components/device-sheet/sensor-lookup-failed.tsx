import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

interface SensorLookupFailedProps {
  isRetrying: boolean;
  onRetry: () => void;
}

/** The row of a sensor the phone could not look up, which may be registered or not. */
export function SensorLookupFailed({ isRetrying, onRetry }: SensorLookupFailedProps) {
  const { t } = useTranslation(["connection", "common"]);

  return (
    <View className="mt-2.5 flex-row items-center justify-between gap-3">
      <Text className="text-muted-foreground shrink text-[12px]">
        {t("connection:registerSensor.lookupFailed")}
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
