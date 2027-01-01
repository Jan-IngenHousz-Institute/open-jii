import React from "react";
import { View } from "react-native";
import { useExitFlowSheetStore } from "~/features/measurement-flow/stores/use-exit-flow-sheet-store";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

// Exit opens the existing exit sheet (Pause / Discard).
export function ResumeUnavailableState() {
  const { t } = useTranslation("measurementFlow");

  return (
    <View className="bg-card border-border flex-1 justify-center rounded-t-xl px-6">
      <Text className="text-foreground mb-3 text-center text-lg font-semibold">
        {t("measurementFlow:flowStates.resumeUnavailable.title")}
      </Text>
      <Text className="text-muted-foreground mb-6 text-center">
        {t("measurementFlow:flowStates.resumeUnavailable.body")}
      </Text>
      <Button
        title={t("measurementFlow:flowStates.resumeUnavailable.exit")}
        onPress={() => useExitFlowSheetStore.getState().open()}
        variant="primary"
        size="md"
      />
    </View>
  );
}
