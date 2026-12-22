import React from "react";
import { View } from "react-native";
import { cn } from "~/shared/ui/cn";

/** With more steps than this the pieces get too short to count, and one line is left. */
export const MAX_PIECES = 12;

interface StepBarProps {
  step: number;
  total: number;
}

/** How far the workbook is. The header says the same in words, so this is not read out. */
export function StepBar({ step, total }: StepBarProps) {
  if (total > MAX_PIECES) {
    return (
      <View testID="step-bar" className="bg-border h-1 overflow-hidden rounded-full">
        <View
          className="bg-primary h-1 rounded-full"
          style={{ width: `${(100 * step) / total}%` }}
        />
      </View>
    );
  }

  return (
    <View testID="step-bar" className="flex-row gap-1">
      {Array.from({ length: total }, (_, index) => (
        <View
          key={index}
          className={cn("h-1 flex-1 rounded-full", index < step ? "bg-primary" : "bg-border")}
        />
      ))}
    </View>
  );
}
