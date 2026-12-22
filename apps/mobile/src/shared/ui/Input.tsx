import { BottomSheetTextInput } from "@gorhom/bottom-sheet";
import { Eye, EyeOff } from "lucide-react-native";
import React, { useState } from "react";
import { View, TextInputProps, ViewStyle, TouchableOpacity } from "react-native";
import { cn } from "~/shared/ui/cn";
import { useInputAccent } from "~/shared/ui/hooks/use-input-accent";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { TextInput, Text } from "~/shared/ui/text";

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
  containerStyle?: ViewStyle;
  isPassword?: boolean;
  leftIcon?: React.ReactNode;
  rightElement?: React.ReactNode;
  /** Rendered as absolutely-positioned children inside the input border box.
   *  Use when you need overlays pinned to a corner of the input (e.g. action
   *  buttons inside a multiline textarea). */
  overlay?: React.ReactNode;
  helper?: string;
  /** When true, renders BottomSheetTextInput instead of TextInput so the
   *  keyboard interacts correctly inside a bottom sheet. */
  asBottomSheet?: boolean;
  /** `line` is one big value on a line, for a page that asks a single question. */
  look?: "filled" | "line";
}

export function Input({
  label,
  error,
  containerStyle,
  isPassword = false,
  leftIcon,
  rightElement,
  overlay,
  helper,
  asBottomSheet = false,
  look = "filled",
  ...props
}: InputProps) {
  const themeColors = useThemeColors();
  const accent = useInputAccent();
  const [isFocused, setIsFocused] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const isLine = look === "line";
  const borderClass = error
    ? "border-destructive"
    : isFocused
      ? "border-primary"
      : isLine
        ? "border-input"
        : "border-transparent";
  const TextComponent = (asBottomSheet ? BottomSheetTextInput : TextInput) as typeof TextInput;

  return (
    <View className="mb-4" style={containerStyle}>
      {label && <Text className="text-foreground mb-1.5 text-sm">{label}</Text>}
      <View
        className={cn(
          "flex-row items-center",
          isLine
            ? "border-b-2"
            : cn("bg-muted border", props.multiline ? "rounded-xl" : "rounded-full"),
          borderClass,
        )}
        style={overlay ? { position: "relative" } : undefined}
      >
        {leftIcon && <View className="pl-4">{leftIcon}</View>}
        <TextComponent
          {...accent}
          // Android text inputs ignore the logical paddings of `px-*` and `py-*`.
          className={cn(
            "text-foreground flex-1 pb-2.5 pt-2.5 font-sans text-base",
            isLine ? "pl-0 pr-0" : leftIcon ? "pl-2.5 pr-4" : "pl-5 pr-4",
          )}
          placeholderTextColor={themeColors.mutedForeground}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          secureTextEntry={isPassword && !showPassword}
          {...props}
        />
        {rightElement}
        {isPassword && (
          <TouchableOpacity onPress={() => setShowPassword(!showPassword)} className="p-2.5">
            {showPassword ? (
              <EyeOff size={20} color={themeColors.foreground} />
            ) : (
              <Eye size={20} color={themeColors.foreground} />
            )}
          </TouchableOpacity>
        )}
        {overlay}
      </View>
      {error ? (
        <Text className="text-destructive mt-1 text-xs">{error}</Text>
      ) : helper ? (
        <Text className="text-muted-foreground mt-1 text-xs">{helper}</Text>
      ) : null}
    </View>
  );
}
