import { X } from "lucide-react-native";
import React, { useRef } from "react";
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

interface NumberEdit {
  renderedValue: string;
  nativeText: string;
  typed: string;
}

/**
 * The field shows 1,234 as 1.234, so the next key comes back without the comma. This puts it back
 * into `text`, because only the next sign tells whether that comma grouped thousands.
 */
function restoreCommas(text: string, value: string, previous: NumberEdit) {
  const { typed } = previous;
  const answer = toAnswer(typed);
  // Android can send the next key before it displays the formatted answer.
  const nativeEdit =
    text.slice(0, -1) === previous.nativeText || text === previous.nativeText.slice(0, -1);
  if (value !== answer && !(nativeEdit && value === previous.renderedValue)) return text;

  const shown = nativeEdit ? previous.nativeText : answer;

  if (text.startsWith(shown)) {
    const added = text.slice(shown.length);
    // A second sign after 1,5 is a slip. It must not turn the answer into 15.
    if (/^[.,]/.test(added) && !GROUPED_THOUSANDS.test(typed)) return answer + added;
    // One key, or a decimal part pasted behind 1,234: the visible 1.234.5 would be no number.
    if (added.length === 1 || added.startsWith(".")) return typed + added;
  }

  if (text === shown.slice(0, -1)) {
    const shortened = typed.slice(0, -1);
    // Before a render the user deletes from the native text, which still has its commas.
    if (value !== answer || toAnswer(shortened) === text) return shortened;
  }

  // More than one key changed, as in a paste over the whole answer.
  return text;
}

export function NumberQuestion({ content, value, onChange }: NumberQuestionProps) {
  const themeColors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  const lastEdit = useRef<NumberEdit>({ renderedValue: value, nativeText: value, typed: value });

  const handleTextChange = (text: string) => {
    const typed = restoreCommas(text, value, lastEdit.current).replace(/[^0-9.,-]/g, "");
    lastEdit.current = { renderedValue: value, nativeText: text, typed };
    onChange(toAnswer(typed));
  };

  const handleClear = () => {
    lastEdit.current = { renderedValue: "", nativeText: "", typed: "" };
    onChange("");
  };

  const hasValue = value && value.length > 0;

  return (
    <View>
      <Input
        placeholder={content.placeholder ?? t("measurementFlow:questionTypes.number.placeholder")}
        value={value}
        onChangeText={handleTextChange}
        onSelectionChange={({ nativeEvent: { selection } }) => {
          // Selected text can be replaced by a paste, so from here on only the shown answer counts.
          if (selection.start !== selection.end) {
            lastEdit.current = { renderedValue: value, nativeText: value, typed: value };
          }
        }}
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
