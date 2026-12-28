import { X } from "lucide-react-native";
import React, { useRef } from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { QuestionContent } from "~/shared/measurements/flow-node";
import { Input } from "~/shared/ui/Input";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

interface NumberQuestionProps {
  content: QuestionContent;
  value: string;
  onChange: (text: string) => void;
}

/** Thousands in groups of three, as in 1,234 or 1,234,567. */
const GROUPED_THOUSANDS = /^-?[1-9]\d{0,2}(,\d{3})+,?$/;

/**
 * Some keyboards type a comma as the decimal sign, so a single comma is one. Several commas, or a
 * comma next to a point, group thousands.
 */
function toAnswer(typed: string) {
  const isDecimalComma = !typed.includes(".") && typed.split(",").length === 2;
  return isDecimalComma ? typed.replace(",", ".") : typed.replaceAll(",", "");
}

/**
 * The field shows 1,234 as 1.234, so the next key comes back without the comma. This puts it back
 * into `text`, because only the next sign tells whether that comma grouped thousands.
 */
function restoreCommas(text: string, shown: string, typed: string) {
  // The answer was cleared or changed from outside.
  if (toAnswer(typed) !== shown) return text;

  if (text.slice(0, -1) === shown) {
    const key = text.slice(-1);
    // A second sign after 1,5 is a slip. It must not turn the answer into 15.
    const isSlip = /[.,]/.test(key) && !GROUPED_THOUSANDS.test(typed);
    return isSlip ? text : typed + key;
  }

  if (text === shown.slice(0, -1)) {
    const shortened = typed.slice(0, -1);
    if (toAnswer(shortened) === text) return shortened;
  }

  // More than one key changed, as in a paste over the whole answer.
  return text;
}

export function NumberQuestion({ content, value, onChange }: NumberQuestionProps) {
  const themeColors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  const typedRef = useRef(value);

  const handleTextChange = (text: string) => {
    const typed = restoreCommas(text, value, typedRef.current).replace(/[^0-9.,-]/g, "");
    typedRef.current = typed;
    onChange(toAnswer(typed));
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
        containerStyle={{ marginBottom: 0 }}
        rightElement={
          hasValue ? (
            <TouchableOpacity
              className="bg-gray-background mr-2 rounded-md p-1"
              onPress={handleClear}
            >
              <X size={20} color={themeColors.onSurface} />
            </TouchableOpacity>
          ) : undefined
        }
      />

      <View className="mt-2">
        {content.min !== undefined && content.max !== undefined && (
          <Text className="text-muted-foreground text-sm">
            {t("measurementFlow:questionTypes.number.range", {
              min: content.min,
              max: content.max,
            })}
          </Text>
        )}
        {content.min !== undefined && content.max === undefined && (
          <Text className="text-muted-foreground text-sm">
            {t("measurementFlow:questionTypes.number.minimum", { min: content.min })}
          </Text>
        )}
        {content.max !== undefined && content.min === undefined && (
          <Text className="text-muted-foreground text-sm">
            {t("measurementFlow:questionTypes.number.maximum", { max: content.max })}
          </Text>
        )}
        {content.required && isNaN(parseFloat(value)) && (
          <Text className="text-destructive text-sm">
            {t("measurementFlow:questionTypes.number.required")}
          </Text>
        )}
      </View>
    </View>
  );
}
