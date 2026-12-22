import { cva } from "class-variance-authority";
import { clsx } from "clsx";
import React from "react";
import {
  TouchableOpacity,
  ActivityIndicator,
  ViewStyle,
  TextStyle,
  TextProps,
  TouchableOpacityProps,
  View,
} from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface ButtonProps extends TouchableOpacityProps {
  title?: string;
  variant?:
    | "primary"
    | "secondary"
    | "outline"
    | "ghost"
    | "surface"
    | "light"
    | "tertiary"
    | "danger";
  size?: "sm" | "md" | "lg";
  isLoading?: boolean;
  isDisabled?: boolean;
  style?: ViewStyle;
  textStyle?: TextStyle;
  icon?: React.ReactNode;
  iconPosition?: "left" | "right";
  // Let the label wrap and fill the button width instead of sizing to content.
  multiline?: boolean;
  numberOfLines?: number;
  ellipsizeMode?: TextProps["ellipsizeMode"];
}

const buttonVariants = cva("rounded-lg items-center justify-center", {
  variants: {
    variant: {
      primary: "bg-primary",
      secondary: "bg-secondary",
      outline: "bg-transparent border border-primary",
      ghost: "bg-transparent",
      surface: "bg-muted",
      light: "bg-muted",
      tertiary: "bg-primary/10 border border-primary",
      danger: "bg-destructive/10 border border-destructive",
    },
    size: {
      sm: "py-1.5 px-3",
      md: "py-2.5 px-4",
      lg: "py-3.5 px-6",
    },
    disabled: {
      true: "opacity-60",
      false: "",
    },
  },
  compoundVariants: [
    {
      variant: "primary",
      disabled: true,
      class: "bg-muted",
    },
    {
      variant: "secondary",
      disabled: true,
      class: "bg-muted",
    },
    {
      variant: "outline",
      disabled: true,
      class: "border-border",
    },
  ],
});

const textVariants = cva("font-semibold text-center", {
  variants: {
    variant: {
      primary: "text-primary-foreground",
      secondary: "text-foreground",
      outline: "text-primary",
      ghost: "text-primary",
      surface: "text-foreground",
      light: "text-foreground",
      tertiary: "text-primary",
      danger: "text-destructive",
    },
    size: {
      sm: "text-sm",
      md: "text-base",
      lg: "text-lg",
    },
    disabled: {
      true: "text-muted-foreground",
      false: "",
    },
  },
});

export function Button({
  title,
  variant = "primary",
  size = "md",
  isLoading = false,
  isDisabled = false,
  style,
  textStyle,
  icon,
  iconPosition = "left",
  multiline = false,
  numberOfLines,
  ellipsizeMode,
  ...props
}: ButtonProps) {
  const colors = useThemeColors();

  const getLoadingColor = () => {
    if (variant === "primary") {
      return colors.primaryForeground;
    }
    return colors.primary;
  };

  // WORKAROUND: Key with timestamp to force remount on every render
  // This bypasses React Native's native style caching bug in Expo SDK 54
  // The timestamp ensures remount even when props stay the same (which was causing the issue)
  const iconOnly = !!icon && !title;
  const renderId = Date.now();
  return (
    <TouchableOpacity
      key={renderId}
      className={buttonVariants({
        variant,
        size: iconOnly ? undefined : size,
        disabled: isDisabled,
      })}
      style={style}
      disabled={isDisabled || isLoading}
      activeOpacity={0.7}
      {...props}
    >
      {isLoading ? (
        <ActivityIndicator size="small" color={getLoadingColor()} />
      ) : iconOnly ? (
        icon
      ) : (
        <View className={clsx("flex-row items-center justify-center", multiline && "w-full")}>
          {icon && iconPosition === "left" && <View className="mr-1">{icon}</View>}
          <Text
            className={clsx(
              textVariants({ variant, size, disabled: isDisabled }),
              multiline && "shrink",
            )}
            style={textStyle}
            numberOfLines={numberOfLines}
            ellipsizeMode={ellipsizeMode}
          >
            {title}
          </Text>
          {icon && iconPosition === "right" && <View className="ml-1">{icon}</View>}
        </View>
      )}
    </TouchableOpacity>
  );
}
