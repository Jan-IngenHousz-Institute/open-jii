import { X } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { QuestionContent } from "~/shared/measurements/flow-node";
import { Input } from "~/shared/ui/Input";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { FieldButton } from "./utils/field-button";

interface NumberQuestionProps {
  content: QuestionContent;
  value: string;
  onChange: (text: string) => void;
}

export function NumberQuestion({ content, value, onChange }: NumberQuestionProps) {
  const themeColors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  const handleTextChange = (text: string) => {
    const numericValue = text.replace(/[^0-9.-]/g, "");
    onChange(numericValue);
  };

  const handleClear = () => {
    onChange("");
  };

  const hasValue = value && value.length > 0;

  return (
    <View>
      <Input
        placeholder={content.placeholder ?? t("measurementFlow:questionTypes.number.placeholder")}
        value={value}
        onChangeText={handleTextChange}
        keyboardType="numeric"
        look="line"
        accessibilityLabel={content.text}
        // The keyboard is the next thing needed, except when there is an answer to look at.
        autoFocus={!value}
        style={{
          // The hint is a sentence, the answer is one number.
          fontSize: hasValue ? 44 : 26,
          lineHeight: hasValue ? 54 : 34,
          minHeight: 76,
        }}
        maxFontSizeMultiplier={1.6}
        containerStyle={{ marginBottom: 0 }}
        rightElement={
          hasValue ? (
            <FieldButton
              icon={<X size={22} color={themeColors.foreground} />}
              onPress={handleClear}
              accessibilityLabel={t("measurementFlow:questionTypes.openEnded.clear")}
            />
          ) : undefined
        }
      />

      <View className="mt-2">
        {content.min !== undefined && content.max !== undefined && (
          <Text className="text-muted-foreground text-[15px]">
            {t("measurementFlow:questionTypes.number.range", {
              min: content.min,
              max: content.max,
            })}
          </Text>
        )}
        {content.min !== undefined && content.max === undefined && (
          <Text className="text-muted-foreground text-[15px]">
            {t("measurementFlow:questionTypes.number.minimum", { min: content.min })}
          </Text>
        )}
        {content.max !== undefined && content.min === undefined && (
          <Text className="text-muted-foreground text-[15px]">
            {t("measurementFlow:questionTypes.number.maximum", { max: content.max })}
          </Text>
        )}
        {content.required && isNaN(parseFloat(value)) && (
          <Text className="text-muted-foreground text-[15px]">
            {t("measurementFlow:questionTypes.number.required")}
          </Text>
        )}
      </View>
    </View>
  );
}
