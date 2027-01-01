import { ChevronRight } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useShallow } from "zustand/react/shallow";
import { useHomeContinueAction } from "~/features/home/hooks/use-home-continue-action";
import { useFlowStepInfo } from "~/features/measurement-flow/hooks/use-flow-step-info";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { Button } from "~/shared/ui/Button";
import { Card } from "~/shared/ui/Card";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export function HomeContinueCard() {
  const { experimentId, experimentLabel, currentFlowStep, isQuestionsSubmitPending } =
    useMeasurementFlowStore(
      useShallow((s) => ({
        experimentId: s.experimentId,
        experimentLabel: s.experimentLabel,
        currentFlowStep: s.currentFlowStep,
        isQuestionsSubmitPending: s.isQuestionsSubmitPending,
      })),
    );
  // Same numbers as the FlowHero, so the card and the flow header never disagree.
  const { currentStep: step, totalSteps: total, progress } = useFlowStepInfo();
  const continueAction = useHomeContinueAction();
  const { t } = useTranslation("home");
  const colors = useThemeColors();

  // Show the card when an experiment is active and the user has moved past the
  // picker (currentFlowStep > 0) or is on the questions-only submit screen.
  const isInProgress = !!experimentId && (currentFlowStep > 0 || isQuestionsSubmitPending);
  if (!isInProgress) return null;

  return (
    <Card
      tone="mint"
      className="border-primary/15 border"
      style={{ padding: 16, marginTop: 0, marginBottom: 12 }}
    >
      <View className="flex-row items-center">
        <View className="bg-primary mr-2 h-1.5 w-1.5 rounded-full" />
        <Text className="text-secondary-foreground text-[11px] font-bold tracking-wider">
          {t("continue.inProgress")}
        </Text>
      </View>

      <Text
        className="text-foreground mt-2"
        style={{ fontFamily: themeFonts.bold, fontSize: 17, lineHeight: 22 }}
        numberOfLines={2}
      >
        {experimentLabel ?? t("continue.untitled")}
      </Text>
      <Text className="text-muted-foreground mt-1 text-[13px]">
        {t("continue.stepOfTotal", { step, total })}
      </Text>

      <View className="bg-primary/15 mt-3 h-1 overflow-hidden rounded-full">
        <View className="bg-primary h-full rounded-full" style={{ width: `${progress * 100}%` }} />
      </View>

      <Button
        title={t("continue.action")}
        onPress={continueAction}
        variant="primary"
        size="md"
        style={{ marginTop: 14, alignSelf: "flex-start" }}
        icon={<ChevronRight size={18} color={colors.primaryForeground} />}
        iconPosition="right"
      />
    </Card>
  );
}
