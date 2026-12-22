import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { QuestionContent } from "~/shared/measurements/flow-node";
import { ChoiceButton } from "~/shared/ui/choice-button";

export interface YesNoQuestionProps {
  content: QuestionContent;
  selectedValue: string;
  onSelect: (value: string) => void;
}

export function YesNoQuestion({ content, selectedValue, onSelect }: YesNoQuestionProps) {
  const { t } = useTranslation("measurementFlow");
  // If required, can't deselect by tapping again
  // if not required, tapping again deselects (sets value to empty string)
  // Both cases it auto advances on select to the next step
  const handleSelect = (value: "Yes" | "No" | "") => {
    let newValue = value;

    if (!content.required && selectedValue === value) {
      newValue = "";
    }

    onSelect(newValue);
  };
  return (
    <View className="grow">
      <ChoiceButton
        label={t("measurementFlow:questionTypes.yesNo.yes")}
        selected={selectedValue === "Yes"}
        onPress={() => handleSelect("Yes")}
        className="min-h-[80px] grow"
        textClassName="text-[34px] leading-[42px]"
      />
      <ChoiceButton
        label={t("measurementFlow:questionTypes.yesNo.no")}
        selected={selectedValue === "No"}
        onPress={() => handleSelect("No")}
        className="min-h-[80px] grow"
        textClassName="text-[34px] leading-[42px]"
        isLast
      />
    </View>
  );
}
