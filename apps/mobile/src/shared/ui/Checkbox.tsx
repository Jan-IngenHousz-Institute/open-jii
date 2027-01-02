import { clsx } from "clsx";
import { Check } from "lucide-react-native";
import React from "react";
import { TouchableOpacity, View } from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface CheckboxProps {
  value: boolean;
  text: string;
  onChange: (value: boolean) => void;
  textSize?: "sm" | "base";
  icon?: React.ReactNode;
  disabled?: boolean;
}

export function Checkbox({
  value,
  text,
  onChange,
  textSize = "base",
  icon,
  disabled = false,
}: CheckboxProps) {
  const themeColors = useThemeColors();

  // WORKAROUND: Key with timestamp to force remount on every render
  // This bypasses React Native's native style caching bug in Expo SDK 54
  // The timestamp ensures remount even when props stay the same (which was causing the issue)
  const renderId = Date.now();

  const checkbox = (
    <View
      className="h-6 w-6 items-center justify-center rounded-lg border-2"
      style={{
        borderColor: value ? themeColors.primary : themeColors.foreground,
        backgroundColor: value ? themeColors.primary : "transparent",
      }}
    >
      {value && <Check size={14} color={themeColors.primaryForeground} strokeWidth={3} />}
    </View>
  );

  return (
    <TouchableOpacity
      key={renderId}
      className="max-w-full flex-row items-center gap-2"
      onPress={() => onChange(!value)}
      disabled={disabled}
      style={disabled ? { opacity: 0.5 } : undefined}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={text}
    >
      {checkbox}
      <View className="shrink flex-row items-center gap-1">
        <Text
          className={clsx(textSize === "sm" ? "text-sm" : "text-base", "text-foreground shrink")}
        >
          {text}
        </Text>
        {icon}
      </View>
    </TouchableOpacity>
  );
}
