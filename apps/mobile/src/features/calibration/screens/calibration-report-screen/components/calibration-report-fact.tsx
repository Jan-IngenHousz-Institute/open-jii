import React from "react";
import { Text, View } from "react-native";

interface CalibrationReportFactProps {
  label: string;
  value: string;
}

export function CalibrationReportFact({ label, value }: CalibrationReportFactProps) {
  return (
    <View className="flex-row justify-between gap-3">
      <Text className="text-muted-body text-[13px]">{label}</Text>
      <Text className="text-on-surface shrink text-right text-[13px]">{value}</Text>
    </View>
  );
}
