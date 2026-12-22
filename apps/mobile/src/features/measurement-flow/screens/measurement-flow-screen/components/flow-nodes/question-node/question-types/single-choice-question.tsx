import { clsx } from "clsx";
import React from "react";
import { View, TouchableOpacity } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { QuestionContent } from "~/shared/measurements/flow-node";
import { Text } from "~/shared/ui/text";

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
  const { t } = useTranslation("measurementFlow");
  const handleOptionSelect = (value: string) => {
    onSelect(value);
  };

  return (
    <View>
      <View className="space-y-2">
        {content.options?.map((option, index) => (
          <TouchableOpacity
            key={index}
            className={clsx(
              "flex-row items-center rounded-lg border p-3",
              selectedValue === option ? "border-primary bg-primary/10" : "border-border bg-card",
            )}
            onPress={() => handleOptionSelect(option)}
            activeOpacity={0.7}
          >
            <View
              className={clsx(
                "mr-3 h-5 w-5 items-center justify-center rounded-full border-2",
                selectedValue === option ? "border-primary bg-primary" : "border-input",
              )}
            >
              {selectedValue === option && (
                <View className="bg-primary-foreground h-2 w-2 rounded-full" />
              )}
            </View>
            <Text
              className={clsx(
                "flex-1 text-base",
                selectedValue === option ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {option}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {content.required && !selectedValue && (
        <Text className="text-destructive mt-2 text-sm">
          {t("measurementFlow:questionTypes.singleChoice.required")}
        </Text>
      )}
    </View>
  );
}
