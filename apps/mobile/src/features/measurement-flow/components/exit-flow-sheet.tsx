import { useRouter } from "expo-router";
import { Pause, Trash2 } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useFlowStepInfo } from "~/features/measurement-flow/hooks/use-flow-step-info";
import { teardownFlow } from "~/features/measurement-flow/services/flow-actions";
import { useExitFlowSheetStore } from "~/features/measurement-flow/stores/use-exit-flow-sheet-store";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { RowItem } from "~/shared/ui/RowItem";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Sheet } from "~/shared/ui/sheet";

export function ExitFlowSheet() {
  const isOpen = useExitFlowSheetStore((s) => s.isOpen);
  const close = useExitFlowSheetStore((s) => s.close);
  const router = useRouter();
  const dismissFlow = () => {
    // Pop the pushed flow back to the tab it launched from; fall back to the
    // tabs root if the flow was somehow the entry route (e.g. a deep link).
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };
  const themeColors = useThemeColors();
  const { t } = useTranslation("measurementFlow");
  const { currentStep, totalSteps } = useFlowStepInfo();

  // Pause just leaves the screen. The flow + answers stores are persisted,
  // so the next launch (or tap on the home Resume card) rehydrates exactly
  // where the user left off.
  const handlePause = () => {
    close();
    dismissFlow();
  };

  const handleDiscard = () => {
    teardownFlow();
    close();
    dismissFlow();
  };

  return (
    <Sheet
      visible={isOpen}
      onClose={close}
      title={t("exitSheet.title")}
      description={t("exitSheet.body", { step: currentStep, total: totalSteps })}
      dismissKeyboardOnPresent
    >
      <View>
        <RowItem
          icon={<Pause size={22} color={themeColors.primary} />}
          title={t("exitSheet.pause")}
          subtitle={t("exitSheet.pauseSub")}
          onPress={handlePause}
        />
        <RowItem
          icon={<Trash2 size={22} color={themeColors.destructive} />}
          title={t("exitSheet.discard")}
          subtitle={t("exitSheet.discardSub")}
          onPress={handleDiscard}
          danger
          isLast
        />
      </View>

      <Button title={t("exitSheet.continue")} onPress={close} size="md" />
    </Sheet>
  );
}
