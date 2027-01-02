import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

import { StepTitle } from "../../../step-page";

interface ErrorStateProps {
  error: any;
}

export function ErrorState({ error }: ErrorStateProps) {
  const { t } = useTranslation("measurementFlow");

  return (
    <View className="gap-4" accessibilityRole="alert">
      <StepTitle>{t("measurementFlow:measurementNode.errorState.title")}</StepTitle>
      <View className="bg-destructive/10 rounded-lg p-4">
        <Text className="text-foreground text-[18px] leading-[26px]">
          {error?.message ?? t("measurementFlow:measurementNode.errorState.fallbackMessage")}
        </Text>
      </View>
    </View>
  );
}
