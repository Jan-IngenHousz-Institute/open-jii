import { clsx } from "clsx";
import { Check } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import React from "react";
import { TouchableOpacity, View } from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface CheckboxProps {
  value: boolean;
  text: string;
  onChange: (value: boolean) => void;
  textSize?: "sm" | "base";
  /** Stands in for the check box: a setting beside a question, which must not look like an answer. */
  icon?: LucideIcon;
  disabled?: boolean;
}

export function Checkbox({
  value,
  text,
  onChange,
  textSize = "base",
  icon: Icon,
  disabled = false,
}: CheckboxProps) {
  const { primary, mutedForeground, primaryForeground } = useThemeColors();

  const checkbox = Icon ? (
    <Icon size={20} color={value ? primary : mutedForeground} />
  ) : (
    <View
      className={clsx(
        "h-6 w-6 items-center justify-center rounded-md border-2",
        value ? "border-primary bg-primary" : "border-foreground bg-transparent",
      )}
    >
      {value && <Check size={14} color={primaryForeground} strokeWidth={3} />}
    </View>
  );

  return (
    <TouchableOpacity
      className="min-h-[48px] flex-row items-center gap-2"
      onPress={() => onChange(!value)}
      disabled={disabled}
      style={disabled ? { opacity: 0.5 } : undefined}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={text}
    >
      {checkbox}
      <View className="flex-row items-center gap-1">
        <Text
          className={clsx(
            textSize === "sm" ? "text-sm" : "text-base",
            !Icon
              ? "text-foreground"
              : value
                ? "text-primary font-semibold"
                : "text-muted-foreground",
          )}
        >
          {text}
        </Text>
        {Icon && value ? <Check size={16} color={primary} strokeWidth={3} /> : null}
      </View>
    </TouchableOpacity>
  );
}
