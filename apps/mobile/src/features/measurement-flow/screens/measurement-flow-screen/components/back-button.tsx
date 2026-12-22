import { ChevronLeft } from "lucide-react-native";
import React from "react";
import { Pressable } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface BackButtonProps {
  onPress: () => void;
}

export function BackButton({ onPress }: BackButtonProps) {
  const { t } = useTranslation("common");
  const themeColors = useThemeColors();

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="-ml-2 min-h-[64px] flex-row items-center justify-center gap-1 rounded-lg pl-2 pr-4 active:opacity-70"
    >
      <ChevronLeft size={20} color={themeColors.primary} />
      <Text className="text-primary text-[18px] font-medium">{t("common:back")}</Text>
    </Pressable>
  );
}
