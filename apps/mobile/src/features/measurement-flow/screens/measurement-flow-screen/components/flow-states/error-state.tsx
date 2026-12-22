import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

export function ErrorState() {
  const { t } = useTranslation("measurementFlow");

  return (
    <View className="p-6">
      <Text className="text-destructive text-center">{t("measurementFlow:flowStates.error")}</Text>
    </View>
  );
}
