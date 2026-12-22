import { cva } from "class-variance-authority";
import React from "react";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import type { PressableProps, StyleProp, ViewStyle } from "react-native";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "destructive";

interface ButtonProps extends Omit<PressableProps, "children" | "disabled" | "style"> {
  title?: string;
  variant?: ButtonVariant;
  /** `lg` is the main action of a measuring step, for a hand in the field. */
  size?: "sm" | "md" | "lg";
  isLoading?: boolean;
  isDisabled?: boolean;
  className?: string;
  style?: StyleProp<ViewStyle>;
  icon?: ReactNode;
  iconPosition?: "left" | "right";
}

const buttonVariants = cva("items-center justify-center rounded-full active:opacity-70", {
  variants: {
    variant: {
      primary: "bg-primary",
      secondary: "bg-secondary",
      quiet: "bg-transparent",
      destructive: "bg-destructive",
    },
    size: {
      sm: "min-h-9 px-4 py-1.5",
      md: "min-h-14 px-6 py-2.5",
      lg: "min-h-[64px] px-6 py-3",
    },
    disabled: { true: "opacity-50", false: "" },
  },
});

const labelVariants = cva("shrink text-center font-semibold", {
  variants: {
    variant: {
      primary: "text-primary-foreground",
      secondary: "text-foreground",
      quiet: "text-primary",
      destructive: "text-destructive-foreground",
    },
    size: { sm: "text-sm", md: "text-base", lg: "text-[18px]" },
  },
});

const SPINNER_COLOR = {
  primary: "primaryForeground",
  secondary: "foreground",
  quiet: "primary",
  destructive: "destructiveForeground",
} as const;

// The small size is drawn at 36 and still takes touches over 48.
const SMALL_HIT_SLOP = 6;

export function Button({
  title,
  variant = "primary",
  size = "md",
  isLoading = false,
  isDisabled = false,
  className,
  icon,
  iconPosition = "left",
  accessibilityState,
  ...props
}: ButtonProps) {
  const colors = useThemeColors();

  return (
    <Pressable
      accessibilityRole="button"
      // The title gives way to a spinner while loading, the name must not.
      accessibilityLabel={title}
      hitSlop={size === "sm" ? SMALL_HIT_SLOP : undefined}
      {...props}
      accessibilityState={{
        disabled: isDisabled || isLoading,
        busy: isLoading,
        ...accessibilityState,
      }}
      className={cn(buttonVariants({ variant, size, disabled: isDisabled }), className)}
      disabled={isDisabled || isLoading}
    >
      {isLoading ? (
        <ActivityIndicator size="small" color={colors[SPINNER_COLOR[variant]]} />
      ) : (
        <View className="flex-row items-center justify-center gap-1.5">
          {iconPosition === "left" ? icon : null}
          {title ? <Text className={labelVariants({ variant, size })}>{title}</Text> : null}
          {iconPosition === "right" ? icon : null}
        </View>
      )}
    </Pressable>
  );
}
