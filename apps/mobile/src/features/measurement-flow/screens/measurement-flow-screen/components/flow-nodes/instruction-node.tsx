import { FileText } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { HtmlViewer } from "~/shared/ui/HtmlViewer";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface InstructionNodeProps {
  content: {
    text: string;
  };
}

export function InstructionNode({ content }: InstructionNodeProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  const isEmpty = !content || content.text === "<p><br></p>";

  return (
    <View className="flex-1 gap-2 px-4 pt-4">
      <Text className="text-foreground text-lg font-bold">
        {t("measurementFlow:instructionNode.heading")}
      </Text>

      <View className="border-border bg-card flex-1 rounded-lg border p-4">
        {isEmpty ? (
          <View className="flex-1 items-center justify-center">
            <View className="bg-muted mb-4 h-14 w-14 items-center justify-center rounded-full">
              <FileText size={26} color={colors.foreground} />
            </View>

            <Text className="text-muted-foreground text-center text-base font-medium">
              {t("measurementFlow:instructionNode.empty")}
            </Text>
          </View>
        ) : (
          <HtmlViewer htmlContent={content.text} />
        )}
      </View>
    </View>
  );
}
