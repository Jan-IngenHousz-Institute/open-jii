import { ChevronRight } from "lucide-react-native";
import React from "react";
import { Pressable, Text, View } from "react-native";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

interface CalibrationChoiceRowProps {
  name: string;
  detail: string;
  /** Absent for a calibration that cannot run on this sensor, whose detail says why. */
  onPress?: () => void;
}

export function CalibrationChoiceRow({ name, detail, onPress }: CalibrationChoiceRowProps) {
  const themeColors = useThemeColors();
  const isRunnable = onPress !== undefined;

  return (
    <Pressable
      onPress={onPress}
      disabled={!isRunnable}
      accessibilityRole={isRunnable ? "button" : undefined}
      className="border-divider flex-row items-center gap-3 rounded-2xl border p-3.5"
    >
      <View className="min-w-0 flex-1">
        <Text className="text-on-surface" style={{ fontFamily: "Poppins-Bold", fontSize: 14 }}>
          {name}
        </Text>
        <Text className="text-muted-body mt-0.5 text-[12px]">{detail}</Text>
      </View>
      {isRunnable ? <ChevronRight size={18} color={themeColors.inactive} /> : null}
    </Pressable>
  );
}
