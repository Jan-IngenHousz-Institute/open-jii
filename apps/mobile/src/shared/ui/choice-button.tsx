import { Check } from "lucide-react-native";
import React from "react";
import { Pressable, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface ChoiceButtonProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  numberOfLines?: number;
  className?: string;
  style?: StyleProp<ViewStyle>;
  textClassName?: string;
  /** `row` is a full-width answer on the page, `chip` fits many short answers beside each other. */
  look?: "row" | "chip";
  isLast?: boolean;
}

/** One answer out of several, e.g. an option of a question. Not an action: use Button for those. */
export function ChoiceButton({
  label,
  selected,
  onPress,
  disabled = false,
  numberOfLines,
  className,
  style,
  textClassName,
  look = "row",
  isLast = false,
}: ChoiceButtonProps) {
  const { primaryForeground } = useThemeColors();
  const isRow = look === "row";

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      className={cn(
        "flex-row items-center active:opacity-60",
        isRow
          ? cn("min-h-[64px] justify-between gap-4 py-3", !isLast && "border-border border-b")
          : cn(
              "min-h-12 justify-center gap-1.5 rounded-full px-4 py-2.5",
              selected ? "bg-primary" : "bg-secondary",
            ),
        disabled && "opacity-50",
        className,
      )}
      style={style}
    >
      <Text
        className={cn(
          "shrink",
          isRow ? "text-[22px] font-medium" : "text-center text-base font-semibold",
          isRow
            ? selected
              ? "text-primary"
              : "text-foreground"
            : selected
              ? "text-primary-foreground"
              : "text-secondary-foreground",
          textClassName,
        )}
        numberOfLines={numberOfLines}
      >
        {label}
      </Text>
      {isRow ? (
        <View
          className={cn(
            "h-7 w-7 items-center justify-center rounded-full border-2",
            selected ? "border-primary bg-primary" : "border-input",
          )}
        >
          {selected ? <Check size={16} color={primaryForeground} strokeWidth={3} /> : null}
        </View>
      ) : null}
    </Pressable>
  );
}
