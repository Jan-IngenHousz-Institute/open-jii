import { X } from "lucide-react-native";
import React from "react";
import { TouchableOpacity } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

interface CalibrationCloseButtonProps {
  onPress: () => void;
}

export function CalibrationCloseButton({ onPress }: CalibrationCloseButtonProps) {
  const { t } = useTranslation("calibration");
  const themeColors = useThemeColors();

  return (
    <TouchableOpacity
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={t("run.close")}
      className="h-11 w-11 items-center justify-center"
    >
      <X size={26} color={themeColors.foreground} />
    </TouchableOpacity>
  );
}
