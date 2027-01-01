import { BottomSheetTextInput } from "@gorhom/bottom-sheet";
import { Eye, EyeOff } from "lucide-react-native";
import React, { useState } from "react";
import { View, TextInputProps, ViewStyle, TouchableOpacity } from "react-native";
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
  /** Drop the gray surface fill, leaving just the border (e.g. a search field
   *  that should sit flat on the page background). */
  transparent?: boolean;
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
  transparent = false,
  ...props
}: InputProps) {
  const themeColors = useThemeColors();
  const [isFocused, setIsFocused] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const borderClass = error ? "border-destructive" : isFocused ? "border-primary" : "border-border";
  const TextComponent = (asBottomSheet ? BottomSheetTextInput : TextInput) as typeof TextInput;

  return (
    <View className="mb-4" style={containerStyle}>
      {label && <Text className="text-foreground mb-1.5 text-sm">{label}</Text>}
      <View
        className={`flex-row items-center rounded-lg border ${borderClass} ${transparent ? "" : "bg-muted"}`}
        style={overlay ? { position: "relative" } : undefined}
      >
        {leftIcon && <View className="pl-3">{leftIcon}</View>}
        <TextComponent
          className="text-foreground flex-1 px-3 py-2.5 text-base"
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
