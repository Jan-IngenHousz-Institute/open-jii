import React from "react";
import { ActivityIndicator, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { StepPage } from "../step-page";

export function LoadingState() {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  return (
    <StepPage>
      <View className="flex-row items-center gap-3">
        <ActivityIndicator color={colors.primary} />
        <Text className="text-foreground shrink text-[18px] font-medium">
          {t("measurementFlow:flowStates.loading")}
        </Text>
      </View>
    </StepPage>
  );
}
