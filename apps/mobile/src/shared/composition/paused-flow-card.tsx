import { useRouter } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useFlowStepInfo } from "~/features/measurement-flow/hooks/use-flow-step-info";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

/** The flow in progress, if there is one. Shown on Home and on Measure. */
export function PausedFlowCard() {
  const router = useRouter();
  const experimentId = useMeasurementFlowStore((s) => s.experimentId);
  const experimentLabel = useMeasurementFlowStore((s) => s.experimentLabel);
  // Same numbers as the FlowHeader, so the card and the flow header never disagree.
  const { currentStep: step, totalSteps: total, progress } = useFlowStepInfo();
  const { t } = useTranslation("measurementFlow");
  const colors = useThemeColors();

  if (!experimentId) return null;

  return (
    <View className="pb-6 pt-2">
      <View className="flex-row items-center">
        <View className="bg-primary mr-2 h-1.5 w-1.5 rounded-full" />
        <Text className="text-primary text-[14px] font-medium">{t("pausedFlow.inProgress")}</Text>
      </View>

      <Text
        className="text-foreground mt-1 text-[24px] font-semibold leading-[30px]"
        numberOfLines={2}
      >
        {experimentLabel ?? t("pausedFlow.untitled")}
      </Text>
      <Text className="text-muted-foreground mt-1 text-[13px]">
        {t("pausedFlow.stepOfTotal", { step, total })}
      </Text>

      <View className="bg-primary/15 mt-3 h-1 overflow-hidden rounded-full">
        <View className="bg-primary h-full rounded-full" style={{ width: `${progress * 100}%` }} />
      </View>

      <Button
        title={t("pausedFlow.action")}
        onPress={() => router.push("/measurement-flow")}
        variant="primary"
        size="md"
        style={{ marginTop: 18 }}
        icon={<ChevronRight size={18} color={colors.primaryForeground} />}
        iconPosition="right"
      />
    </View>
  );
}
