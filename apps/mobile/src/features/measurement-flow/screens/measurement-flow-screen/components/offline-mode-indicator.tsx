import { CheckCircle2 } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface OfflineModeIndicatorProps {
  isVisible: boolean;
}

export function OfflineModeIndicator({ isVisible }: OfflineModeIndicatorProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  if (!isVisible) {
    return null;
  }

  return (
    <View
      className="flex-row items-center gap-1 rounded border px-2 py-0.5"
      style={{
        backgroundColor: colors.statusActiveForeground + "15",
        borderColor: colors.statusActiveForeground + "40",
      }}
    >
      <CheckCircle2 size={12} color={colors.statusActiveForeground} />
      <Text className="text-[10px] font-medium" style={{ color: colors.statusActiveForeground }}>
        {t("measurementFlow:offlineIndicator.ready")}
      </Text>
    </View>
  );
}
