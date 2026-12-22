import { ChevronRight } from "lucide-react-native";
import React from "react";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

interface NextButtonProps {
  onPress: () => void;
  isDisabled?: boolean;
}

export function NextButton({ onPress, isDisabled = false }: NextButtonProps) {
  const { t } = useTranslation("measurementFlow");
  const { primaryForeground } = useThemeColors();

  return (
    <Button
      title={t("measurementFlow:navigation.next")}
      onPress={onPress}
      isDisabled={isDisabled}
      size="lg"
      className="flex-1"
      icon={<ChevronRight size={20} color={primaryForeground} />}
      iconPosition="right"
    />
  );
}
