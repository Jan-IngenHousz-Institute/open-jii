import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

export function EmptyState() {
  const { t } = useTranslation("measurementFlow");

  return (
    <View className="bg-card border-border flex-1 justify-center rounded-t-xl">
      <Text className="text-muted-foreground text-center">
        {t("measurementFlow:flowStates.empty")}
      </Text>
    </View>
  );
}
