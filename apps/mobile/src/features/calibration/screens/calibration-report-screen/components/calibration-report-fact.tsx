import React from "react";
import { View } from "react-native";
import { Text } from "~/shared/ui/text";

interface CalibrationReportFactProps {
  label: string;
  value: string;
}

export function CalibrationReportFact({ label, value }: CalibrationReportFactProps) {
  return (
    <View className="flex-row justify-between gap-3">
      <Text className="text-muted-foreground text-[13px]">{label}</Text>
      <Text className="text-foreground shrink text-right text-[13px]">{value}</Text>
    </View>
  );
}
