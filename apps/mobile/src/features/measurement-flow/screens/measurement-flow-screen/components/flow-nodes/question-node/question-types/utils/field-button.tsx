import React from "react";
import type { ReactNode } from "react";
import { Pressable } from "react-native";

interface FieldButtonProps {
  icon: ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
}

/** A small action inside or beside a field, with a full-size touch area. */
export function FieldButton({ icon, onPress, accessibilityLabel }: FieldButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      className="h-[56px] w-[56px] items-center justify-center rounded-lg active:opacity-60"
    >
      {icon}
    </Pressable>
  );
}
