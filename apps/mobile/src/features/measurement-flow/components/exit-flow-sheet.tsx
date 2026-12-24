import { BottomSheetModal, BottomSheetView } from "@gorhom/bottom-sheet";
import { useRouter } from "expo-router";
import { ChevronRight, Pause, Trash2 } from "lucide-react-native";
import React from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFlowStepInfo } from "~/features/measurement-flow/hooks/use-flow-step-info";
import { teardownFlow } from "~/features/measurement-flow/services/flow-actions";
import { useExitFlowSheetStore } from "~/features/measurement-flow/stores/use-exit-flow-sheet-store";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { Button } from "~/shared/ui/Button";
import { useBottomSheetController } from "~/shared/ui/hooks/use-bottom-sheet-controller";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export function ExitFlowSheet() {
  const isOpen = useExitFlowSheetStore((s) => s.isOpen);
  const close = useExitFlowSheetStore((s) => s.close);
  const router = useRouter();
  const dismissFlow = () => {
    // Pop the pushed flow back to the tab it launched from; fall back to the
    // tabs root if the flow was somehow the entry route (e.g. a deep link).
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/");
  };
  const insets = useSafeAreaInsets();
  const themeColors = useThemeColors();
  const { t } = useTranslation("measurementFlow");
  const { sheetRef, renderBackdrop } = useBottomSheetController({
    visible: isOpen,
    dismissKeyboardOnPresent: true,
  });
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
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      backdropComponent={renderBackdrop}
      onDismiss={close}
      handleIndicatorStyle={{ backgroundColor: themeColors.mutedForeground }}
      backgroundStyle={{ backgroundColor: themeColors.card }}
      stackBehavior="push"
    >
      <BottomSheetView className="bg-card gap-3 px-4" style={{ paddingBottom: insets.bottom + 16 }}>
        <Text className="text-foreground" style={{ fontFamily: themeFonts.bold, fontSize: 20 }}>
          {t("exitSheet.title")}
        </Text>
        <Text className="text-muted-foreground text-[13.5px] leading-5">
          {t("exitSheet.body", { step: currentStep, total: totalSteps })}
        </Text>

        <Pressable
          onPress={handlePause}
          className="bg-muted border-border flex-row items-center gap-3 rounded-xl border p-3.5"
        >
          <View
            className="h-10 w-10 items-center justify-center rounded-xl"
            style={{ backgroundColor: themeColors.primary + "30" }}
          >
            <Pause size={20} color={themeColors.primary} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-[15px] font-bold" style={{ color: themeColors.primary }}>
              {t("exitSheet.pause")}
            </Text>
            <Text className="text-muted-foreground mt-0.5 text-[12.5px]">
              {t("exitSheet.pauseSub")}
            </Text>
          </View>
          <ChevronRight size={20} color={themeColors.primary} />
        </Pressable>

        <Pressable
          onPress={handleDiscard}
          className="border-destructive/40 bg-card flex-row items-center gap-3 rounded-xl border p-3.5"
        >
          <View
            className="h-10 w-10 items-center justify-center rounded-xl"
            style={{ backgroundColor: themeColors.destructive + "30" }}
          >
            <Trash2 size={20} color={themeColors.destructive} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-destructive text-[15px] font-bold">{t("exitSheet.discard")}</Text>
            <Text className="text-muted-foreground mt-0.5 text-[12.5px]">
              {t("exitSheet.discardSub")}
            </Text>
          </View>
          <ChevronRight size={20} color={themeColors.destructive} />
        </Pressable>

        <Button title={t("exitSheet.continue")} onPress={close} variant="ghost" size="md" />
      </BottomSheetView>
    </BottomSheetModal>
  );
}
