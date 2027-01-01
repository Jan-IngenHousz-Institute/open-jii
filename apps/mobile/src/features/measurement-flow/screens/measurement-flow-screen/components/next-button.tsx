import clsx from "clsx";
import { ChevronRight } from "lucide-react-native";
import React from "react";
import { TouchableOpacity } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface NextButtonProps {
  onPress: () => void;
  isDisabled?: boolean;
}

export function NextButton({ onPress, isDisabled = false }: NextButtonProps) {
  const { t } = useTranslation("measurementFlow");
  const colors = useThemeColors();

  // WORKAROUND: Key with timestamp to force remount on every render — bypasses
  // a native style caching bug in Expo SDK 54.
  const renderId = Date.now();

  return (
    <TouchableOpacity
      key={renderId}
      onPress={onPress}
      disabled={isDisabled}
      className={clsx(
        "bg-primary h-[44px] flex-row items-center justify-center gap-1 rounded-lg px-5",
        isDisabled && "opacity-50",
      )}
    >
      <Text className="text-primary-foreground text-lg font-semibold">
        {t("measurementFlow:navigation.next")}
      </Text>
      <ChevronRight size={20} color={colors.primaryForeground} />
    </TouchableOpacity>
  );
}
