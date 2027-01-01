import React from "react";
import { View, ActivityIndicator } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export function LoadingState() {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  return (
    <View className="bg-card border-border flex-1 justify-center rounded-t-xl">
      <View className="items-center py-8">
        <ActivityIndicator size="large" color={colors.primary} />
        <Text className="text-muted-foreground mt-4 text-center">
          {t("measurementFlow:flowStates.loading")}
        </Text>
      </View>
    </View>
  );
}
