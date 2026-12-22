import React from "react";
import { Keyboard, View } from "react-native";
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { advanceWithAnswer } from "~/features/measurement-flow/services/flow-actions";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";

import { useBackStep } from "../hooks/use-back-step";
import { BackButton } from "./back-button";
import { NextButton } from "./next-button";

export function NavigationButtons() {
  const { t } = useTranslation("measurementFlow");
  const {
    flowNodes,
    currentFlowStep,
    experimentId,
    isFromOverview,
    isQuestionsSubmitPending,
    returnToOverview,
    iterationCount,
  } = useMeasurementFlowStore();

  const goBack = useBackStep();
  const keyboard = useAnimatedKeyboard();
  const insets = useSafeAreaInsets();

  const navStyle = useAnimatedStyle(() => ({
    paddingBottom: Math.max(insets.bottom, keyboard.height.value),
  }));
  // Get current node to check type
  const currentNode = flowNodes[currentFlowStep];
  const currentAnswer = useFlowAnswersStore((s) =>
    currentNode?.type === "question" ? s.getAnswer(iterationCount, currentNode.id) : undefined,
  );
  const isInstructionOrQuestion =
    currentNode?.type === "instruction" || currentNode?.type === "question";

  // Show navigation buttons only for instruction/question nodes, not on the
  // submit/review screen. Branch nodes route automatically and must never show
  // Back/Next (the `!== "branch"` guard is defensive — branch isn't an
  // instruction/question anyway).
  const shouldShowNavigationButtons =
    !!experimentId &&
    isInstructionOrQuestion &&
    currentNode?.type !== "branch" &&
    !isQuestionsSubmitPending;

  if (!shouldShowNavigationButtons) {
    return null;
  }

  // yes_no and multi_choice advance on tap. They need Next only to skip an optional question,
  // or to go on from an answer that is already there.
  const isAutoAdvanceQuestion =
    currentNode?.type === "question" &&
    (currentNode.content.kind === "yes_no" || currentNode.content.kind === "multi_choice");

  const handleReturnToOverview = () => {
    Keyboard.dismiss();
    returnToOverview();
  };

  const handleNextPress = () => {
    Keyboard.dismiss();
    // For questions, use shared utility to handle answer logic and advance
    if (currentNode?.type === "question") {
      advanceWithAnswer(currentNode, currentAnswer ?? "");
    } else {
      // For non-question nodes, just advance
      useMeasurementFlowStore.getState().nextStep();
    }
  };

  // For questions, check if answer is valid
  const isNextDisabled =
    currentNode?.type === "question" && currentNode.content.required && !currentAnswer;

  return (
    <Animated.View className="w-full" style={navStyle}>
      {isFromOverview ? (
        <View className="px-[22px] pb-3 pt-2">
          <Button
            title={t("measurementFlow:navigation.backToOverview")}
            onPress={handleReturnToOverview}
            isDisabled={isNextDisabled}
            size="lg"
          />
        </View>
      ) : (
        <View className="flex-row items-center px-[22px] pb-3 pt-2">
          <BackButton onPress={goBack} />
          {(!isAutoAdvanceQuestion || !currentNode.content.required || !!currentAnswer) && (
            <NextButton onPress={handleNextPress} isDisabled={isNextDisabled} />
          )}
        </View>
      )}
    </Animated.View>
  );
}
