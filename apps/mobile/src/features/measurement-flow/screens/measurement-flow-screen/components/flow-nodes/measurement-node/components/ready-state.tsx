import { Bookmark, ChevronRight, Repeat2 } from "lucide-react-native";
import React from "react";
import { Pressable, View } from "react-native";
import type { ScanTiming } from "~/features/connection/utils/plan-scan";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useTranslation } from "~/shared/i18n";
import type { FlowNode } from "~/shared/measurements/flow-node";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { StepTitle } from "../../../step-page";
import { ScanPlan } from "./scan-plan";

/** Up to this many answers get tall rows. More stay close together, so there is less to scroll. */
const ROOMY_ROWS = 4;

interface ReadyStateProps {
  /** The schedule of the scan that follows, if there is one. */
  timings?: (ScanTiming | undefined)[];
  onCardPress: (index: number) => void;
}

/** The answers so far, each one a way back to its question, and what the device will do. */
export function ReadyState({ timings = [], onCardPress }: ReadyStateProps) {
  const themeColors = useThemeColors();
  const { t } = useTranslation("measurementFlow");
  const { flowNodes, iterationCount } = useMeasurementFlowStore();
  const { getAnswer, isAutoincrementEnabled, isRememberAnswerEnabled } = useFlowAnswersStore();

  const questionEntries: { node: FlowNode; index: number }[] = flowNodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => node.type === "question");

  const title =
    questionEntries.length > 0
      ? t("measurementFlow:measurementNode.readyState.overviewHeading")
      : t("measurementFlow:measurementNode.readyState.noQuestions");

  return (
    <View className="grow">
      <StepTitle className="pb-3 text-[24px] leading-[30px]">{title}</StepTitle>

      {questionEntries.map(({ node, index }) => {
        const label =
          node.content?.text ??
          node.name ??
          t("measurementFlow:measurementNode.readyState.defaultQuestionLabel");
        const answer = getAnswer(iterationCount, node.id);
        const hasAnswer = !!answer?.trim();
        const isAutoincrement = isAutoincrementEnabled(node.id);
        const Kept = isAutoincrement ? Repeat2 : Bookmark;

        return (
          <Pressable
            key={node.id}
            accessibilityRole="button"
            onPress={() => onCardPress(index)}
            className={cn(
              "border-border flex-row items-center gap-3 border-t py-2.5 active:opacity-70",
              questionEntries.length <= ROOMY_ROWS ? "min-h-[96px]" : "min-h-[68px]",
            )}
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-muted-foreground text-[15px]" numberOfLines={2}>
                {label}
              </Text>
              <View className="flex-row items-center gap-1.5">
                <Text
                  numberOfLines={2}
                  className={
                    hasAnswer
                      ? "text-foreground shrink text-[22px] font-semibold"
                      : "text-muted-foreground shrink text-[22px]"
                  }
                >
                  {hasAnswer ? answer : t("measurementFlow:measurementNode.readyState.notSet")}
                </Text>
                {(isAutoincrement || isRememberAnswerEnabled(node.id)) && (
                  <Kept size={16} color={themeColors.foreground} />
                )}
              </View>
            </View>
            <ChevronRight size={20} color={themeColors.mutedForeground} />
          </Pressable>
        );
      })}

      {timings.some(Boolean) && (
        <View className="border-border mt-auto border-t pt-3">
          <ScanPlan timings={timings} />
        </View>
      )}
    </View>
  );
}
