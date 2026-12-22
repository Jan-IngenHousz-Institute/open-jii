import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { View } from "react-native";
import { withAlpha } from "~/shared/theme/with-alpha";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

/** Where the picture meets the page: in light the page lies over the field, in dark the field fades. */
export function DayBottomEdge({ height }: { height: number }) {
  const { scheme, background } = useThemeColors();
  if (scheme === "light")
    return (
      <View
        pointerEvents="none"
        className="bg-background absolute inset-x-0 bottom-0 h-7 rounded-t-[28px]"
      />
    );
  return (
    <LinearGradient
      pointerEvents="none"
      style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: height * 0.44 }}
      colors={[
        withAlpha(background, 0),
        withAlpha(background, 0.34),
        withAlpha(background, 0.82),
        background,
      ]}
      locations={[0, 0.41, 0.77, 1]}
    />
  );
}
