import React from "react";
import { View } from "react-native";
import { QuestionContent } from "~/shared/measurements/flow-node";
import { ChoiceButton } from "~/shared/ui/choice-button";

export interface SingleChoiceQuestionProps {
  content: QuestionContent;
  selectedValue: string;
  onSelect: (value: string) => void;
}

export function SingleChoiceQuestion({
  content,
  selectedValue,
  onSelect,
}: SingleChoiceQuestionProps) {
  return (
    <View className="grow">
      {content.options?.map((option, index) => (
        <ChoiceButton
          key={index}
          label={option}
          selected={selectedValue === option}
          onPress={() => onSelect(option)}
          className="grow"
          isLast={index === (content.options?.length ?? 0) - 1}
        />
      ))}
    </View>
  );
}
