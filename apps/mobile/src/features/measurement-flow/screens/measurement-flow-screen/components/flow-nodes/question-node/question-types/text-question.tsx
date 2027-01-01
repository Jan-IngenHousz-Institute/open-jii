import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { QuestionContent } from "~/shared/measurements/flow-node";
import { Input } from "~/shared/ui/Input";
import { Text } from "~/shared/ui/text";

interface TextQuestionProps {
  content: QuestionContent;
  value: string;
  onChange: (text: string) => void;
}

export function TextQuestion({ content, value, onChange }: TextQuestionProps) {
  const { t } = useTranslation("measurementFlow");

  return (
    <View>
      <Input
        placeholder={content.placeholder ?? t("measurementFlow:questionTypes.text.placeholder")}
        value={value}
        onChangeText={onChange}
        look="line"
        accessibilityLabel={content.text}
        // The keyboard is the next thing needed, except when there is an answer to look at.
        autoFocus={!value}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        style={{ minHeight: 88, fontSize: 18, lineHeight: 26 }}
        containerStyle={{ marginBottom: 0 }}
      />
      {content.required && !value && (
        <Text className="text-muted-foreground mt-2 text-[15px]">
          {t("measurementFlow:questionTypes.text.required")}
        </Text>
      )}
    </View>
  );
}
