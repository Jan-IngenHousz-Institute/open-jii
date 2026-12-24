import { ScanQrCode } from "lucide-react-native";
import React from "react";
import { Pressable, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { QuestionContent } from "~/shared/measurements/flow-node";
import { Input } from "~/shared/ui/Input";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { FieldButton } from "./utils/field-button";

interface OpenEndedQuestionProps {
  content: QuestionContent;
  value: string;
  onChange: (text: string) => void;
  onQRPress?: () => void;
}

export function OpenEndedQuestion({ content, value, onChange, onQRPress }: OpenEndedQuestionProps) {
  const themeColors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  return (
    <View className="gap-2">
      <Input
        placeholder={
          content.placeholder ?? t("measurementFlow:questionTypes.openEnded.placeholder")
        }
        value={value}
        onChangeText={onChange}
        accessibilityLabel={content.text}
        multiline
        numberOfLines={5}
        textAlignVertical="top"
        style={{ minHeight: 150, paddingBottom: 52, fontSize: 18, lineHeight: 26 }}
        containerStyle={{ marginBottom: 0, width: "100%" }}
        overlay={
          <>
            {value.length > 0 && (
              <Pressable
                accessibilityRole="button"
                className="absolute bottom-0 left-0 min-h-12 justify-center px-3 active:opacity-60"
                onPress={() => onChange("")}
              >
                <Text className="text-primary text-base font-semibold">
                  {t("measurementFlow:questionTypes.openEnded.clear")}
                </Text>
              </Pressable>
            )}
            {onQRPress && (
              <View className="absolute bottom-0 right-0">
                <FieldButton
                  icon={<ScanQrCode size={24} color={themeColors.primary} />}
                  onPress={onQRPress}
                  accessibilityLabel={t("measurementFlow:questionNode.scanCode")}
                />
              </View>
            )}
          </>
        }
      />

      {content.required && !value && (
        <Text className="text-muted-foreground text-[15px]">
          {t("measurementFlow:questionTypes.openEnded.required")}
        </Text>
      )}
    </View>
  );
}
