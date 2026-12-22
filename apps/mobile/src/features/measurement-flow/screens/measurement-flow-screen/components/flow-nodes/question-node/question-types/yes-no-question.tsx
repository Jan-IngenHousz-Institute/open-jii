import { Check, X } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { QuestionContent } from "~/shared/measurements/flow-node";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export interface YesNoQuestionProps {
  content: QuestionContent;
  selectedValue: string;
  onSelect: (value: string) => void;
}

export function YesNoQuestion({ content, selectedValue, onSelect }: YesNoQuestionProps) {
  const { t } = useTranslation("measurementFlow");
  const colors = useThemeColors();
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
    <View className="flex-1 items-start justify-start">
      <View className="flex-row gap-4">
        <Button
          title={t("measurementFlow:questionTypes.yesNo.yes")}
          variant={selectedValue === "Yes" ? "tertiary" : "light"}
          style={{ flex: 1, minHeight: 70 }}
          textStyle={{ fontSize: 20 }}
          onPress={() => handleSelect("Yes")}
          icon={
            selectedValue === "Yes" ? (
              <Check size={20} color={colors.primary} strokeWidth={3} />
            ) : undefined
          }
          iconPosition="right"
        />

        <Button
          title={t("measurementFlow:questionTypes.yesNo.no")}
          variant={selectedValue === "No" ? "danger" : "light"}
          style={{ flex: 1, minHeight: 70 }}
          textStyle={{ fontSize: 20 }}
          onPress={() => handleSelect("No")}
          icon={
            selectedValue === "No" ? (
              <X size={20} color={colors.destructive} strokeWidth={3} />
            ) : undefined
          }
          iconPosition="right"
        />
      </View>

      {content.required && !selectedValue && (
        <Text className="text-destructive mt-2 text-center text-sm">
          {t("measurementFlow:questionTypes.yesNo.required")}
        </Text>
      )}
    </View>
  );
}
